package service

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/extensions/sessionmoderation/engine"
	"github.com/QuantumNous/new-api/model"
)

func moderationChannel(ctx context.Context, j engine.Job) (*model.Channel, string, string, string) {
	s := j.Settings
	typ := constant.ChannelTypeOpenAI
	if s.API == "messages" {
		typ = constant.ChannelTypeAnthropic
	}
	if j.Event.Kind != "" && j.Event.ChannelID <= 0 {
		return nil, "", "", "reviewer_not_independent"
	}
	businessBase := j.BusinessBase
	if j.Event.ChannelID > 0 && businessBase == "" {
		var business model.Channel
		if err := model.DB.WithContext(ctx).Select("type", "base_url").First(&business, j.Event.ChannelID).Error; err != nil {
			return nil, "", "", "reviewer_not_independent"
		}
		businessBase = business.GetBaseURL()
		if businessBase == "" {
			businessBase = constant.GetChannelBaseURL(business.Type)
		}
	}
	if j.Event.ChannelID > 0 {
		business, err := url.Parse(businessBase)
		if err != nil || business.Hostname() == "" {
			return nil, "", "", "reviewer_not_independent"
		}
	}
	channel, name, base, failure := reviewChannel(ctx, s.Channel, typ, s.Model, j.Event.ChannelID, businessBase)
	if failure != "" {
		return nil, "", "", failure
	}
	u, _ := url.Parse(base)
	if u.Scheme != "https" && u.Hostname() != "localhost" && u.Hostname() != "127.0.0.1" && u.Hostname() != "::1" {
		return nil, "", "", "reviewer_unavailable"
	}
	return channel, name, strings.TrimSuffix(base, "/v1") + "/v1/", ""
}

func ValidateModerationChannel(ctx context.Context, s engine.Settings) error {
	if !s.External {
		return nil
	}
	_, _, _, failure := moderationChannel(ctx, engine.Job{Settings: s})
	if failure != "" {
		return engine.ErrInvalid
	}
	return nil
}

func RunModerationReview(ctx context.Context, j *engine.Job) engine.Assessment {
	s := j.Settings
	if !s.External || len(j.Sample.Segments) == 0 {
		return engine.Assessment{Verdict: "uninspected"}
	}
	ctx, cancel := context.WithTimeout(ctx, time.Duration(s.Timeout)*time.Second)
	defer cancel()
	start := time.Now()
	defer func() { j.Event.LatencyMS = time.Since(start).Milliseconds() }()
	channel, name, base, failure := moderationChannel(ctx, *j)
	if failure != "" {
		return engine.Assessment{Verdict: failure}
	}
	j.Event.Reviewer = s.Model
	input, err := common.Marshal(j.Sample.Segments)
	invalid := engine.Assessment{Verdict: "invalid_review"}
	unavailable := engine.Assessment{Verdict: "reviewer_unavailable"}
	if err != nil {
		return invalid
	}
	payload := map[string]any{"model": name}
	path := s.API
	user := map[string]string{"role": "user", "content": string(input)}
	switch s.API {
	case "chat_completions":
		path = "chat/completions"
		payload["messages"] = []map[string]string{{"role": "system", "content": s.Prompt()}, user}
		payload["max_tokens"] = 600
	case "responses":
		payload["instructions"] = s.Prompt()
		payload["input"] = string(input)
		payload["store"] = false
		payload["max_output_tokens"] = 600
	case "messages":
		payload["system"] = s.Prompt()
		payload["messages"] = []map[string]string{user}
		payload["max_tokens"] = 600
	case "moderations":
		payload["input"] = string(input)
	default:
		return invalid
	}
	data, err := common.Marshal(payload)
	if err != nil {
		return invalid
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+path, bytes.NewReader(data))
	if err != nil {
		return unavailable
	}
	req.Header.Set("Content-Type", "application/json")
	if s.API == "messages" {
		req.Header.Set("x-api-key", channel.Key)
		req.Header.Set("anthropic-version", "2023-06-01")
	} else {
		req.Header.Set("Authorization", "Bearer "+channel.Key)
	}
	client, err := GetHttpClientWithProxySettings(channel.GetSetting().Proxy, channel.GetSetting())
	if err != nil || client == nil {
		return unavailable
	}
	isolated := *client
	isolated.Jar = nil
	isolated.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := isolated.Do(req)
	if err != nil {
		return unavailable
	}
	defer resp.Body.Close()
	if resp.StatusCode == 429 {
		return engine.Assessment{Verdict: "rate_limited"}
	}
	if resp.StatusCode != 200 {
		return unavailable
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 65537))
	if err != nil || len(body) > 65536 {
		return invalid
	}
	type part struct {
		Type string
		Text string
	}
	var response struct {
		Error   any
		Choices []struct {
			Finish  string `json:"finish_reason"`
			Message struct{ Content string }
		}
		Status string
		Output []struct {
			Type    string
			Content []part
		}
		Stop    string `json:"stop_reason"`
		Content []part
		Results []struct{ Flagged *bool }
		Usage   struct {
			Total  int64 `json:"total_tokens"`
			Input  int64 `json:"input_tokens"`
			Output int64 `json:"output_tokens"`
		}
	}
	if common.Unmarshal(body, &response) != nil || response.Error != nil {
		return invalid
	}
	j.Event.Tokens = max(0, response.Usage.Total, response.Usage.Input+response.Usage.Output)
	var text string
	switch s.API {
	case "chat_completions":
		if len(response.Choices) != 1 || response.Choices[0].Finish != "stop" {
			return invalid
		}
		text = response.Choices[0].Message.Content
	case "responses":
		if response.Status != "completed" {
			return invalid
		}
		for _, message := range response.Output {
			if message.Type == "reasoning" {
				continue
			}
			if message.Type != "message" || len(message.Content) != 1 || message.Content[0].Type != "output_text" || text != "" {
				return invalid
			}
			text = message.Content[0].Text
		}
	case "messages":
		if response.Stop != "end_turn" || len(response.Content) != 1 || response.Content[0].Type != "text" {
			return invalid
		}
		text = response.Content[0].Text
	case "moderations":
		// A provider score without source evidence can only raise a review flag.
		if len(response.Results) != 1 || response.Results[0].Flagged == nil {
			return invalid
		}
		if *response.Results[0].Flagged {
			return engine.Assessment{Verdict: "uncertain"}
		}
		return engine.Assessment{Verdict: "allow"}
	}
	return engine.Parse(text, j.Sample.Segments)
}
