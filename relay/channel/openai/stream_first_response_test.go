package openai

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestHasResponsesStreamOutput(t *testing.T) {
	t.Parallel()
	assert.False(t, hasResponsesStreamOutput(`{"type":"response.created","response":{"status":"in_progress"}}`))
	assert.False(t, hasResponsesStreamOutput(`{"type":"response.output_text.delta","delta":""}`))
	assert.False(t, hasResponsesStreamOutput(`{"type":"response.completed","response":{"output":[]}}`))
	assert.True(t, hasResponsesStreamOutput(`{"type":"response.reasoning_summary_text.delta","delta":"Thinking"}`))
	assert.True(t, hasResponsesStreamOutput(`{"type":"response.output_text.delta","delta":"<svg"}`))
	assert.True(t, hasResponsesStreamOutput(`{"type":"response.done","response":{"output":[{"type":"message","content":[{"type":"output_text","text":"21"}]}]}}`))
}

func TestHasOpenAIStreamOutput(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		data string
		want bool
	}{
		{
			name: "role and empty content keepalive chunk",
			data: `{"id":"chatcmpl-1","object":"chat.completion.chunk","created":1700000005,"model":"gpt-4o","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}`,
			want: false,
		},
		{
			name: "role only chunk",
			data: `{"id":"chatcmpl-1","object":"chat.completion.chunk","created":1700000000,"model":"gpt-4o","choices":[{"index":0,"delta":{"role":"assistant"}}]}`,
			want: false,
		},
		{
			name: "null content and empty tool calls",
			data: `{"choices":[{"index":0,"delta":{"role":"assistant","content":null,"reasoning_content":null,"tool_calls":[]},"finish_reason":null}]}`,
			want: false,
		},
		{
			name: "usage only chunk with empty choices",
			data: `{"id":"chatcmpl-1","choices":[],"usage":{"prompt_tokens":100,"completion_tokens":0,"total_tokens":100}}`,
			want: false,
		},
		{
			name: "zero output content filter terminal chunk",
			data: `{"choices":[{"index":0,"delta":{"content":""},"finish_reason":"content_filter"}],"usage":{"prompt_tokens":100,"completion_tokens":0,"total_tokens":100}}`,
			want: false,
		},
		{
			name: "legacy completions empty text",
			data: `{"choices":[{"index":0,"text":"","finish_reason":null}]}`,
			want: false,
		},
		{
			name: "inline error object",
			data: `{"error":{"message":"upstream failed","type":"server_error"}}`,
			want: false,
		},
		{
			name: "non-json payload",
			data: `not-json`,
			want: false,
		},
		{
			name: "text content token",
			data: `{"choices":[{"index":0,"delta":{"content":"Hello"}}]}`,
			want: true,
		},
		{
			name: "whitespace content token",
			data: `{"choices":[{"index":0,"delta":{"content":" "}}]}`,
			want: true,
		},
		{
			name: "reasoning_content token",
			data: `{"choices":[{"index":0,"delta":{"reasoning_content":"The"}}]}`,
			want: true,
		},
		{
			name: "reasoning alias token",
			data: `{"choices":[{"index":0,"delta":{"reasoning":"Step 1"}}]}`,
			want: true,
		},
		{
			name: "reasoning_details array",
			data: `{"choices":[{"index":0,"delta":{"reasoning_details":[{"type":"reasoning.text","text":"step"}]}}]}`,
			want: true,
		},
		{
			name: "refusal token",
			data: `{"choices":[{"index":0,"delta":{"refusal":"I cannot help with that."}}]}`,
			want: true,
		},
		{
			name: "tool_calls chunk",
			data: `{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"get_weather","arguments":""}}]}}]}`,
			want: true,
		},
		{
			name: "legacy function_call chunk",
			data: `{"choices":[{"index":0,"delta":{"function_call":{"name":"get_weather","arguments":""}}}]}`,
			want: true,
		},
		{
			name: "audio chunk",
			data: `{"choices":[{"index":0,"delta":{"audio":{"id":"audio_1","data":"//uQ"}}}]}`,
			want: true,
		},
		{
			name: "annotations chunk",
			data: `{"choices":[{"index":0,"delta":{"annotations":[{"type":"url_citation"}]}}]}`,
			want: true,
		},
		{
			name: "multimodal content array",
			data: `{"choices":[{"index":0,"delta":{"content":[{"type":"text","text":"Hi"}]}}]}`,
			want: true,
		},
		{
			name: "legacy completions non-empty text",
			data: `{"choices":[{"index":0,"text":"Hello"}]}`,
			want: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			assert.Equal(t, tt.want, hasOpenAIStreamOutput(tt.data))
		})
	}
}

func TestOaiStreamHandler_FirstResponseTimeSkipsEmptyChunks(t *testing.T) {
	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })

	pr, pw := io.Pipe()
	go func() {
		defer pw.Close()
		_, _ = fmt.Fprint(pw, "data: {\"id\":\"chatcmpl-1\",\"object\":\"chat.completion.chunk\",\"created\":1700000005,\"model\":\"gpt-4o\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"\"},\"finish_reason\":null}]}\n\n")
		time.Sleep(80 * time.Millisecond)
		_, _ = fmt.Fprint(pw, "data: {\"id\":\"chatcmpl-1\",\"object\":\"chat.completion.chunk\",\"created\":1700000000,\"model\":\"gpt-4o\",\"choices\":[{\"index\":0,\"delta\":{\"reasoning_content\":\"Think\"},\"finish_reason\":null}]}\n\n")
		_, _ = fmt.Fprint(pw, "data: {\"id\":\"chatcmpl-1\",\"object\":\"chat.completion.chunk\",\"created\":1700000000,\"model\":\"gpt-4o\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"Hello\"},\"finish_reason\":null}]}\n\n")
		_, _ = fmt.Fprint(pw, "data: {\"id\":\"chatcmpl-1\",\"object\":\"chat.completion.chunk\",\"created\":1700000000,\"model\":\"gpt-4o\",\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":100,\"completion_tokens\":10,\"total_tokens\":110}}\n\n")
		_, _ = fmt.Fprint(pw, "data: [DONE]\n\n")
	}()

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	stream := true
	info, err := relaycommon.GenRelayInfo(c, types.RelayFormatOpenAI, &dto.GeneralOpenAIRequest{Model: "gpt-4o", Stream: &stream}, nil)
	require.NoError(t, err)
	info.ChannelMeta = &relaycommon.ChannelMeta{UpstreamModelName: "gpt-4o"}
	info.DisablePing = true

	usage, apiErr := OaiStreamHandler(c, info, &http.Response{Body: pr})
	require.Nil(t, apiErr)
	require.NotNil(t, usage)
	assert.Equal(t, 100, usage.PromptTokens)
	assert.Equal(t, 10, usage.CompletionTokens)
	assert.True(t, info.HasSendResponse())
	assert.GreaterOrEqual(t, info.FirstResponseTime.Sub(info.StartTime), 70*time.Millisecond)
	assert.Contains(t, recorder.Body.String(), `"reasoning_content":"Think"`)
	assert.Contains(t, recorder.Body.String(), `"content":"Hello"`)
}

func TestOaiStreamHandler_ZeroOutputDoesNotSetFirstResponseTime(t *testing.T) {
	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })

	body := strings.Join([]string{
		`data: {"id":"chatcmpl-2","object":"chat.completion.chunk","created":1700000005,"model":"gpt-4o-mini","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}`,
		`data: {"id":"chatcmpl-2","object":"chat.completion.chunk","created":1700000000,"model":"gpt-4o-mini","choices":[{"index":0,"delta":{"content":""},"finish_reason":"content_filter"}],"usage":{"prompt_tokens":100,"completion_tokens":0,"total_tokens":100}}`,
		`data: [DONE]`,
		``,
	}, "\n\n")

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	stream := true
	info, err := relaycommon.GenRelayInfo(c, types.RelayFormatOpenAI, &dto.GeneralOpenAIRequest{Model: "gpt-4o-mini", Stream: &stream}, nil)
	require.NoError(t, err)
	info.ChannelMeta = &relaycommon.ChannelMeta{UpstreamModelName: "gpt-4o-mini"}
	info.DisablePing = true

	usage, apiErr := OaiStreamHandler(c, info, &http.Response{Body: io.NopCloser(strings.NewReader(body))})
	require.Nil(t, apiErr)
	require.NotNil(t, usage)
	assert.Equal(t, 0, usage.CompletionTokens)
	assert.False(t, info.HasSendResponse())
}

func TestStructuredSafetyRefusal(t *testing.T) {
	require.NoError(t, i18n.Init())
	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })
	const refusal = `{"error":{"code":"cyber_policy","message":"This content was flagged for possible cybersecurity risk.","type":"invalid_request_error"}}`
	const role = `{"choices":[{"index":0,"delta":{"role":"assistant","content":""}}]}`
	const failedWithUsage = `{"type":"response.failed","response":{"error":{"code":"cyber_policy"},"usage":{"input_tokens":21,"total_tokens":21}}}`
	const inline = `{"error":{"code":"cyber_policy"},"usage":{"prompt_tokens":21}}`
	const partial = `{"choices":[{"index":0,"delta":{"content":"answer"}}]}`
	const reported = `{"choices":[],"usage":{"prompt_tokens":21,"total_tokens":21}}`
	for _, tc := range []struct {
		name    string
		format  types.RelayFormat
		handler func(*gin.Context, *relaycommon.RelayInfo, *http.Response) (*dto.Usage, *types.NewAPIError)
		frames  []string
		billed  int
	}{
		{"claude", types.RelayFormatClaude, OaiStreamHandler, []string{refusal}, 0},
		{"metadata only", types.RelayFormatOpenAI, OaiStreamHandler, []string{role, refusal}, 0},
		{"partial", types.RelayFormatOpenAI, OaiStreamHandler, []string{partial, refusal}, 270000},
		{"usage", types.RelayFormatOpenAI, OaiStreamHandler, []string{reported, role, refusal}, 21},
		{"inline usage", types.RelayFormatOpenAI, OaiStreamHandler, []string{inline}, 21},
		{"responses", types.RelayFormatOpenAIResponses, OaiResponsesStreamHandler, []string{`{"type":"response.failed","response":{"error":{"code":"cyber_policy"}}}`}, 0},
		{"responses to chat", types.RelayFormatOpenAI, OaiResponsesToChatStreamHandler, []string{`{"type":"error","code":"cyber_policy"}`}, 0},
		{"chat to responses", types.RelayFormatOpenAIResponses, OaiChatToResponsesStreamHandler, []string{refusal}, 0},
		{"responses reported", types.RelayFormatOpenAIResponses, OaiResponsesStreamHandler, []string{failedWithUsage}, 21},
		{"responses partial", types.RelayFormatOpenAIResponses, OaiResponsesStreamHandler, []string{`{"type":"response.output_text.delta","delta":"answer"}`, failedWithUsage}, 21},
		{"responses inline chat usage", types.RelayFormatOpenAIResponses, OaiResponsesStreamHandler, []string{inline}, 21},
		{"responses to chat reported", types.RelayFormatOpenAI, OaiResponsesToChatStreamHandler, []string{failedWithUsage}, 21},
		{"responses to chat partial", types.RelayFormatOpenAI, OaiResponsesToChatStreamHandler, []string{`{"type":"response.output_text.delta","delta":"answer"}`, refusal}, 270000},
		{"chat to responses reported", types.RelayFormatOpenAIResponses, OaiChatToResponsesStreamHandler, []string{inline}, 21},
		{"chat to responses partial", types.RelayFormatOpenAIResponses, OaiChatToResponsesStreamHandler, []string{partial, refusal}, 270000},
	} {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			path := "/v1/chat/completions"
			switch tc.format {
			case types.RelayFormatClaude:
				path = "/v1/messages"
			case types.RelayFormatOpenAIResponses:
				path = "/v1/responses"
			}
			c.Request = httptest.NewRequest(http.MethodPost, path, nil)
			stream := true
			info, err := relaycommon.GenRelayInfo(c, types.RelayFormatOpenAI, &dto.GeneralOpenAIRequest{Model: "gpt-4o", Stream: &stream}, nil)
			require.NoError(t, err)
			info.ChannelMeta = &relaycommon.ChannelMeta{UpstreamModelName: "gpt-4o"}
			info.DisablePing = true
			info.RelayFormat = tc.format
			info.EnsureClaudeConvertInfo()
			info.SetEstimatePromptTokens(270000)
			body := "data: " + strings.Join(tc.frames, "\n\ndata: ") + "\n\ndata: [DONE]\n\n"
			usage, apiErr := tc.handler(c, info, &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))})
			if tc.billed == 0 {
				require.NotNil(t, apiErr)
				assert.Equal(t, http.StatusBadRequest, apiErr.StatusCode)
				assert.Equal(t, types.ErrorCode("cyber_policy"), apiErr.GetErrorCode())
				assert.True(t, types.IsSkipRetryError(apiErr))
				assert.Nil(t, usage)
			} else {
				require.Nil(t, apiErr)
				require.NotNil(t, usage)
				assert.Equal(t, tc.billed, usage.PromptTokens)
				assert.Contains(t, recorder.Body.String(), "cyber_policy")
				if strings.HasSuffix(tc.name, "partial") {
					assert.Positive(t, usage.CompletionTokens)
					assert.Equal(t, usage.PromptTokens+usage.CompletionTokens, usage.TotalTokens)
					assert.Contains(t, recorder.Body.String(), "answer")
				}
			}
			if strings.HasPrefix(tc.name, "chat to responses") {
				assert.Equal(t, 1, strings.Count(recorder.Body.String(), "event: response.failed"))
				assert.NotContains(t, recorder.Body.String(), "event: response.completed")
			}
			assert.True(t, info.StreamStatus.ResponseFailed())
		})
	}
}
