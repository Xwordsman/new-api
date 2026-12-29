package service

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"slices"
	"strconv"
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
	switch s.API {
	case "decisions":
		typ = constant.ChannelTypeGemini
	case "messages":
		typ = constant.ChannelTypeAnthropic
	}
	if j.Event.Kind != "" && j.Event.ChannelID <= 0 && !(j.LocalRejection && s.Mode == "shadow") {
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
	if s.API == "decisions" {
		if name != engine.GeminiDecision2 {
			return nil, "", "", "reviewer_unavailable"
		}
		return channel, name, strings.TrimSuffix(base, "/v1beta") + "/v1beta/", ""
	}
	return channel, name, strings.TrimSuffix(base, "/v1") + "/v1/", ""
}

var ErrReviewHostConflict = fmt.Errorf("%w: review channels share a host", engine.ErrInvalid)

func ValidateModerationChannel(ctx context.Context, s engine.Settings) error {
	if !s.External {
		return nil
	}
	s = s.ActiveReviewer()
	_, _, base, failure := moderationChannel(ctx, engine.Job{Settings: s})
	if failure == "" && s.FallbackChannel > 0 {
		primary := s.Channel
		s.Channel, s.Model = s.FallbackChannel, s.FallbackModel
		_, _, _, failure = moderationChannel(ctx, engine.Job{Settings: s, Event: engine.Event{ChannelID: primary}, BusinessBase: base})
		if failure == "reviewer_not_independent" {
			return ErrReviewHostConflict
		}
	}
	if failure != "" {
		return engine.ErrInvalid
	}
	return nil
}

func RunModerationReview(ctx context.Context, j *engine.Job) engine.Assessment {
	s := j.Settings.ActiveReviewer()
	if !s.External || !s.HasReviewInput(j.Sample) {
		return engine.Assessment{Verdict: "uninspected"}
	}
	ctx, cancel := context.WithTimeout(ctx, time.Duration(s.Timeout)*time.Second)
	defer cancel()
	start := time.Now()
	defer func() { j.Event.LatencyMS = time.Since(start).Milliseconds() }()
	// A channel serving the business request cannot review it. Give the
	// independent primary the whole deadline and preserve its failure reason.
	if s.FallbackChannel == 0 || s.FallbackChannel == j.Event.ChannelID {
		return reviewAttempt(ctx, j, s)
	}
	primary, cancelPrimary := context.WithTimeout(ctx, time.Duration(s.Timeout)*time.Second/2)
	a := reviewAttempt(primary, j, s)
	cancelPrimary()
	if ctx.Err() != nil {
		return a
	}
	switch a.Verdict {
	case "reviewer_not_independent", "reviewer_unavailable", "rate_limited", "invalid_review", "output_limit":
		s.Channel, s.Model = s.FallbackChannel, s.FallbackModel
		primaryTokens := j.Event.Tokens
		j.Event.Tokens = 0
		result := reviewAttempt(ctx, j, s)
		j.Event.Tokens += min(primaryTokens, math.MaxInt64-j.Event.Tokens)
		if result.Verdict == "reviewer_not_independent" && a.Verdict != "reviewer_not_independent" {
			return a
		}
		return result
	}
	return a
}

func reviewAttempt(ctx context.Context, j *engine.Job, s engine.Settings) engine.Assessment {
	attempt := *j
	attempt.Settings = s
	channel, name, base, failure := moderationChannel(ctx, attempt)
	if failure != "" {
		return engine.Assessment{Verdict: failure}
	}
	j.Event.Reviewer = "#" + strconv.Itoa(s.Channel) + " " + s.Model
	invalid := engine.Assessment{Verdict: "invalid_review"}
	unavailable := engine.Assessment{Verdict: "reviewer_unavailable"}
	path := s.API
	var decisions engine.DecisionRequest
	var data []byte
	var err error
	if s.API == "decisions" {
		decisions, err = s.Decisions(j.Sample)
		if err != nil {
			return invalid
		}
		data, err = common.Marshal(decisions)
	} else {
		if s.API == "chat_completions" {
			path = "chat/completions"
		}
		data, err = moderationPayload(s, name, j.Sample)
	}
	if err != nil {
		return invalid
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+path, bytes.NewReader(data))
	if err != nil {
		return unavailable
	}
	req.Header.Set("Content-Type", "application/json")
	switch s.API {
	case "decisions":
		req.Header.Set("x-goog-api-key", channel.Key)
	case "messages":
		req.Header.Set("x-api-key", channel.Key)
		req.Header.Set("anthropic-version", "2023-06-01")
	default:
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
	if s.API == "decisions" && resp.StatusCode == http.StatusBadRequest {
		var failure struct{ Error struct{ Code string } }
		if common.DecodeJson(io.LimitReader(resp.Body, 65536), &failure) == nil &&
			slices.Contains([]string{"safety", "prohibited_content", "blocklist", "image_safety", "content_blocked"}, failure.Error.Code) {
			return engine.Assessment{Verdict: "review_filtered"}
		}
	}
	if resp.StatusCode != 200 {
		return unavailable
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 65537))
	if err != nil || len(body) > 65536 {
		return invalid
	}
	if s.API == "decisions" {
		assessment, tokens := decisions.Assess(body)
		j.Event.Tokens = tokens
		return assessment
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
		Status     string
		Incomplete struct{ Reason string } `json:"incomplete_details"`
		OutputText string                  `json:"output_text"`
		Output     []struct {
			Type    string
			Content []part
		}
		Stop    string `json:"stop_reason"`
		Content []part
		Results []struct {
			Flagged    *bool
			Categories map[string]bool
			Scores     map[string]float64 `json:"category_scores"`
		}
		Usage struct {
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
		if len(response.Choices) == 1 && response.Choices[0].Finish == "length" {
			return engine.Assessment{Verdict: "output_limit"}
		}
		if len(response.Choices) != 1 || response.Choices[0].Finish != "stop" {
			return invalid
		}
		text = response.Choices[0].Message.Content
	case "responses":
		if response.Status == "incomplete" && response.Incomplete.Reason == "max_output_tokens" {
			return engine.Assessment{Verdict: "output_limit"}
		}
		if response.Status != "completed" {
			return invalid
		}
		if len(response.Output) == 0 {
			text = response.OutputText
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
		if response.Stop == "max_tokens" {
			return engine.Assessment{Verdict: "output_limit"}
		}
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
			result := response.Results[0]
			return classifierFinding(result.Categories, result.Scores)
		}
		return engine.Assessment{Verdict: "allow"}
	}
	return engine.Parse(text, j.Sample.Segments)
}

func moderationPayload(s engine.Settings, name string, sample engine.Sample) ([]byte, error) {
	input, err := common.Marshal(sample.Segments)
	if err != nil {
		return nil, err
	}
	payload := map[string]any{"model": name}
	user := map[string]string{"role": "user", "content": string(input)}
	switch s.API {
	case "chat_completions":
		payload["messages"] = []map[string]string{{"role": "system", "content": s.Prompt()}, user}
		payload["max_tokens"] = s.MaxOutput
		payload["stream"] = false
		if s.JSONMode != "text" {
			payload["response_format"] = reviewResponseFormat(s.API, s.JSONMode)
		}
	case "responses":
		payload["instructions"] = s.Prompt()
		payload["input"] = string(input)
		payload["store"] = false
		payload["max_output_tokens"] = s.MaxOutput
		if s.JSONMode != "text" {
			payload["text"] = map[string]any{"format": reviewResponseFormat(s.API, s.JSONMode)}
		}
	case "messages":
		payload["system"] = s.Prompt()
		payload["messages"] = []map[string]string{user}
		payload["max_tokens"] = s.MaxOutput
	case "moderations":
		var current []string
		for _, segment := range sample.Segments {
			if segment.Source == "current" {
				current = append(current, segment.Text)
			}
		}
		payload["input"] = strings.Join(current, "\n")
	default:
		return nil, engine.ErrInvalid
	}
	return common.Marshal(payload)
}

func reviewResponseFormat(api, mode string) map[string]any {
	if mode != "json_schema" {
		return map[string]any{"type": "json_object"}
	}
	fields := []string{"verdict", "category", "severity", "confidence", "reason", "source", "evidence"}
	properties := map[string]any{}
	for _, field := range fields {
		properties[field] = map[string]string{"type": "string"}
	}
	properties["confidence"] = map[string]any{"type": "number", "minimum": 0, "maximum": 1}
	properties["verdict"] = map[string]any{"type": "string", "enum": []string{"allow", "uncertain", "unsafe"}}
	schema := map[string]any{"type": "object", "properties": properties, "required": fields, "additionalProperties": false}
	format := map[string]any{"name": "moderation", "strict": true, "schema": schema}
	if api == "responses" {
		format["type"] = mode
		return format
	}
	return map[string]any{"type": mode, "json_schema": format}
}

func classifierFinding(categories map[string]bool, scores map[string]float64) engine.Assessment {
	a := engine.Assessment{Verdict: "uncertain", Source: "current", Category: "other"}
	for _, pair := range [][2]string{
		{"sexual/minors", "minors"}, {"illicit/violent", "violence"}, {"violence/graphic", "violence"}, {"violence", "violence"}, {"hate/threatening", "hate"}, {"hate", "hate"}, {"harassment/threatening", "harassment"}, {"harassment", "harassment"}, {"self-harm/instructions", "self_harm"}, {"self-harm/intent", "self_harm"}, {"self-harm", "self_harm"}, {"sexual", "adult"}, {"illicit", "other"},
	} {
		name, category := pair[0], pair[1]
		if !categories[name] {
			continue
		}
		score := scores[name]
		if score < 0 || score > 1 {
			return engine.Assessment{Verdict: "invalid_review"}
		}
		if a.Severity != "" && score <= a.Confidence {
			continue
		}
		a.Category, a.Confidence, a.Severity = category, score, "low"
		if score >= 0.9 {
			a.Severity = "high"
		} else if score >= 0.5 {
			a.Severity = "medium"
		}
		if category == "minors" {
			break
		}
	}
	return a
}
