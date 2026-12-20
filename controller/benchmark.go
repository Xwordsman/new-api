package controller

import (
	"bufio"
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/extensions/benchmark"
	"github.com/QuantumNous/new-api/extensions/channelmonitor"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

// RunBenchmarkProbe samples the same group routing pool as an API request and
// uses the channel-test executor (platform expense; no user wallet deduction).
func RunBenchmarkProbe(ctx context.Context, group, modelName, prompt string, maxTokens int, protocol string) (benchmark.ProbeResult, error) {
	result := benchmark.ProbeResult{}
	if maxTokens < 16 || maxTokens > 32768 {
		return result, errors.New("invalid benchmark token limit")
	}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	path := "/v1/chat/completions"
	switch protocol {
	case "", benchmark.ProtocolAuto:
		if strings.Contains(strings.ToLower(modelName), "codex") {
			path = "/v1/responses"
		}
	case benchmark.ProtocolResponses:
		path = "/v1/responses"
	case benchmark.ProtocolChat:
	default:
		return result, errors.New("invalid benchmark protocol")
	}
	c.Request = httptest.NewRequestWithContext(ctx, http.MethodPost, path, nil)
	common.SetContextKey(c, constant.ContextKeyUsingGroup, group)
	channel, _, selectionErr := service.SelectChannelForRequest(c, modelName, &service.RetryParam{Ctx: c, TokenGroup: group, ModelName: modelName, RequestPath: path})
	if selectionErr != nil || channel == nil {
		return result, errors.New("benchmark route unavailable")
	}
	result.ChannelID = channel.Id
	userID, err := resolveChannelTestUserID(nil)
	if err != nil {
		return result, err
	}
	endpoint := string(constant.EndpointTypeOpenAI)
	result.Protocol = benchmark.ProtocolChat
	if path == "/v1/responses" || channel.Type == constant.ChannelTypeCodex {
		endpoint = string(constant.EndpointTypeOpenAIResponse)
		result.Protocol = benchmark.ProtocolResponses
	}
	response := executeChannelTest(ctx, channel, userID, modelName, endpoint, true, &channelProbeOptions{group: group, prompt: prompt, maxTokens: uint(maxTokens)})
	if response.localErr != nil {
		return result, errors.New("benchmark upstream request failed")
	}
	if response.newAPIError != nil {
		return result, errors.New("benchmark upstream response failed")
	}
	result.Quota, result.TTFTMS = response.quota, response.ttftMS
	stream, err := benchmarkStreamOutput(response.body, result.Protocol == benchmark.ProtocolResponses)
	if response.usage != nil {
		result.InputTokens = response.usage.PromptTokens
		result.OutputTokens = response.usage.CompletionTokens
		if cached := response.usage.PromptTokensDetails.CachedTokens; cached > 0 {
			result.CachedTokens = &cached
		} else if !common.GetContextKeyBool(response.context, constant.ContextKeyLocalCountTokens) {
			result.CachedTokens = stream.cachedTokens
		}
	}
	result.Output, result.Truncated = stream.output, stream.truncated
	return result, err
}

// RunChannelMonitorProbe uses normal group selection without retries or wallet
// settlement. Only text generation endpoints are allowed for this tiny probe.
func RunChannelMonitorProbe(ctx context.Context, group, modelName string) (channelmonitor.ProbeResult, error) {
	result := channelmonitor.ProbeResult{}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	path := "/v1/chat/completions"
	if strings.Contains(strings.ToLower(modelName), "codex") {
		path = "/v1/responses"
	}
	c.Request = httptest.NewRequestWithContext(ctx, http.MethodPost, path, nil)
	common.SetContextKey(c, constant.ContextKeyUsingGroup, group)
	channel, _, selectionErr := service.SelectChannelForRequest(c, modelName, &service.RetryParam{Ctx: c, TokenGroup: group, ModelName: modelName, RequestPath: path})
	if selectionErr != nil || channel == nil {
		return result, errors.New("monitor route unavailable")
	}
	result.ChannelID = channel.Id
	userID, err := resolveChannelTestUserID(nil)
	if err != nil {
		return result, errors.New("monitor test account unavailable")
	}
	endpoint := string(constant.EndpointTypeOpenAI)
	if path == "/v1/responses" || channel.Type == constant.ChannelTypeCodex {
		endpoint = string(constant.EndpointTypeOpenAIResponse)
	}
	response := executeChannelTest(ctx, channel, userID, modelName, endpoint, true, &channelProbeOptions{
		group: group, prompt: channelmonitor.ProbePrompt, maxTokens: channelmonitor.ProbeMaxTokens, monitor: true,
	})
	if response.localErr != nil || response.newAPIError != nil {
		return result, errors.New("monitor upstream request failed")
	}
	stream, err := benchmarkStreamOutput(response.body, endpoint == string(constant.EndpointTypeOpenAIResponse))
	if err != nil || strings.TrimSpace(stream.output) == "" {
		return result, errors.New("monitor empty or interrupted response")
	}
	if response.usage != nil {
		result.InputTokens = response.usage.PromptTokens
		result.OutputTokens = response.usage.CompletionTokens
	}
	result.TTFTMS = response.ttftMS
	return result, nil
}

type benchmarkStream struct {
	output       string
	truncated    bool
	cachedTokens *int
}

// The normalized usage uses an int for cache reads. Preserve the distinction
// between an explicit zero and a stream with no cache reporting.
type benchmarkUsage struct {
	Prompt struct {
		Cached *int `json:"cached_tokens"`
	} `json:"prompt_tokens_details"`
	Input struct {
		Cached *int `json:"cached_tokens"`
	} `json:"input_tokens_details"`
	Hits *int `json:"prompt_cache_hit_tokens"`
}

// benchmarkStreamOutput grades only user-visible output, never reasoning or
// tool deltas. A protocol terminal is required even if an adaptor emitted DONE
// after an interrupted stream. Responses terminal output replaces deltas so
// the same answer is not concatenated twice.
func benchmarkStreamOutput(body []byte, responses bool) (benchmarkStream, error) {
	var stream benchmarkStream
	var output strings.Builder
	terminal := false
	scanner := bufio.NewScanner(bytes.NewReader(body))
	scanner.Buffer(make([]byte, 4096), 8<<20)
	for scanner.Scan() {
		line, ok := strings.CutPrefix(scanner.Text(), "data:")
		if !ok {
			continue
		}
		line = strings.TrimSpace(line)
		if line == "" || line == "[DONE]" {
			continue
		}
		var event struct {
			Usage   json.RawMessage `json:"usage"`
			Type    string          `json:"type"`
			Delta   string          `json:"delta"`
			Error   any             `json:"error"`
			Choices []struct {
				Index int `json:"index"`
				Delta struct {
					Content string `json:"content"`
				} `json:"delta"`
				FinishReason *string `json:"finish_reason"`
			} `json:"choices"`
			Response *struct {
				Usage  json.RawMessage `json:"usage"`
				Status string          `json:"status"`
				Output []struct {
					Type    string `json:"type"`
					Content []struct {
						Type string `json:"type"`
						Text string `json:"text"`
					} `json:"content"`
				} `json:"output"`
			} `json:"response"`
		}
		if common.UnmarshalJsonStr(line, &event) != nil || event.Error != nil || event.Type == "error" || event.Type == "response.failed" || event.Type == "response.cancelled" {
			return stream, errors.New("benchmark stream failed")
		}
		if responses {
			switch event.Type {
			case "response.output_text.delta":
				output.WriteString(event.Delta)
			case "response.completed", "response.incomplete", "response.done":
				terminal = true
				stream.truncated = event.Type == "response.incomplete" || (event.Response != nil && event.Response.Status == "incomplete")
				if event.Response != nil {
					var usage benchmarkUsage
					if common.Unmarshal(event.Response.Usage, &usage) == nil {
						stream.cachedTokens = cmp.Or(usage.Input.Cached, usage.Prompt.Cached, usage.Hits)
					}
				}
				if event.Response != nil && event.Response.Output != nil {
					output.Reset()
					for _, item := range event.Response.Output {
						if item.Type != "message" {
							continue
						}
						for _, part := range item.Content {
							if part.Type == "output_text" {
								output.WriteString(part.Text)
							}
						}
					}
				}
			}
		} else {
			if len(event.Usage) > 0 {
				var usage benchmarkUsage
				if common.Unmarshal(event.Usage, &usage) == nil {
					stream.cachedTokens = cmp.Or(usage.Prompt.Cached, usage.Input.Cached, usage.Hits, stream.cachedTokens)
				}
			}
			for _, choice := range event.Choices {
				if choice.Index != 0 {
					continue
				}
				output.WriteString(choice.Delta.Content)
				if choice.FinishReason != nil && *choice.FinishReason != "" {
					terminal = true
					stream.truncated = *choice.FinishReason != "stop"
				}
			}
		}
		if output.Len() > 512<<10 {
			return stream, errors.New("benchmark output too large")
		}
	}
	if scanner.Err() != nil || !terminal {
		return stream, errors.New("benchmark stream interrupted")
	}
	stream.output = output.String()
	return stream, nil
}
