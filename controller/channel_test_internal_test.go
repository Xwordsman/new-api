package controller

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGetChannelDefaultBaseURLsUsesBuiltInDefaults(t *testing.T) {
	originalBaseURLs := constant.ChannelBaseURLs
	constant.ChannelBaseURLs = append([]string(nil), originalBaseURLs...)
	constant.ChannelBaseURLs[constant.ChannelTypeDeepSeek] = "https://deepseek.server.example"
	t.Cleanup(func() {
		constant.ChannelBaseURLs = originalBaseURLs
	})

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/channel/default_base_urls", nil)
	GetChannelDefaultBaseURLs(c)

	require.Equal(t, http.StatusOK, recorder.Code)
	var response struct {
		Success bool           `json:"success"`
		Data    map[int]string `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success)
	assert.Equal(t, "https://deepseek.server.example", response.Data[constant.ChannelTypeDeepSeek])
	assert.Equal(t, "https://api.openai.com", response.Data[constant.ChannelTypeOpenAI])
	assert.NotContains(t, response.Data, constant.ChannelTypeAzure)
	assert.NotContains(t, response.Data, constant.ChannelTypeNewAPI)
	assert.NotContains(t, response.Data, constant.ChannelTypeTaskPlugin)
}

func TestValidateChannelProxy(t *testing.T) {
	tests := []struct {
		name    string
		proxy   string
		wantErr bool
	}{
		{name: "empty"},
		{name: "http", proxy: "http://proxy.example:8080"},
		{name: "https", proxy: "https://proxy.example:8443"},
		{name: "socks5", proxy: "socks5://proxy.example"},
		{name: "socks5h", proxy: "socks5h://proxy.example:1080/"},
		{name: "unsupported", proxy: "ftp://proxy.example", wantErr: true},
		{name: "path", proxy: "socks5://proxy.example:1080/path", wantErr: true},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			setting, err := common.Marshal(dto.ChannelSettings{Proxy: test.proxy})
			require.NoError(t, err)
			channel := &model.Channel{
				Type:    constant.ChannelTypeOpenAI,
				Setting: common.GetPointer(string(setting)),
			}

			err = validateChannel(channel, false)

			if test.wantErr {
				require.ErrorContains(t, err, "invalid channel proxy")
				return
			}
			require.NoError(t, err)
		})
	}
}

func TestValidateChannelRequiresNewAPIBaseURL(t *testing.T) {
	tests := []struct {
		name    string
		baseURL *string
		wantErr bool
	}{
		{name: "missing", wantErr: true},
		{name: "blank", baseURL: common.GetPointer("  "), wantErr: true},
		{name: "configured", baseURL: common.GetPointer("https://new-api.example")},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			channel := &model.Channel{
				Type:    constant.ChannelTypeNewAPI,
				BaseURL: test.baseURL,
			}

			err := validateChannel(channel, false)

			if test.wantErr {
				require.ErrorContains(t, err, "New API channel base URL cannot be empty")
				return
			}
			require.NoError(t, err)
		})
	}
}

func TestNewAPIChannelRegistration(t *testing.T) {
	apiType, ok := common.ChannelType2APIType(constant.ChannelTypeNewAPI)

	require.True(t, ok)
	assert.Equal(t, constant.APITypeNewAPI, apiType)
	assert.Equal(t, "New API", constant.GetChannelTypeName(constant.ChannelTypeNewAPI))
	require.Greater(t, len(constant.ChannelBaseURLs), constant.ChannelTypeNewAPI)
	assert.Empty(t, constant.ChannelBaseURLs[constant.ChannelTypeNewAPI])
}

func TestResponsesCompactChannelSupport(t *testing.T) {
	tests := []struct {
		name        string
		channelType int
		apiType     int
		want        bool
	}{
		{name: "OpenAI", channelType: constant.ChannelTypeOpenAI, apiType: constant.APITypeOpenAI, want: true},
		{name: "Azure", channelType: constant.ChannelTypeAzure, apiType: constant.APITypeOpenAI, want: true},
		{name: "Codex", channelType: constant.ChannelTypeCodex, apiType: constant.APITypeCodex, want: true},
		{name: "Advanced Custom", channelType: constant.ChannelTypeAdvancedCustom, apiType: constant.APITypeAdvancedCustom, want: true},
		{name: "Sub2API", channelType: constant.ChannelTypeSub2API, apiType: constant.APITypeSub2API, want: true},
		{name: "New API", channelType: constant.ChannelTypeNewAPI, apiType: constant.APITypeNewAPI, want: true},
		{name: "Anthropic", channelType: constant.ChannelTypeAnthropic, apiType: constant.APITypeAnthropic, want: false},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			assert.Equal(t, test.want, common.SupportsResponsesCompact(test.channelType, test.apiType))
		})
	}
}

func TestMultiprotocolGatewayEndpointTypes(t *testing.T) {
	want := []constant.EndpointType{
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
		constant.EndpointTypeOpenAIResponseCompact,
		constant.EndpointTypeAnthropic,
		constant.EndpointTypeGemini,
		constant.EndpointTypeOpenAIAlphaSearch,
	}

	assert.Equal(t, want, common.GetEndpointTypesByChannelType(constant.ChannelTypeNewAPI, "gpt-5"))
	assert.Equal(t, want, common.GetEndpointTypesByChannelType(constant.ChannelTypeSub2API, "gpt-5"))
}

func TestCopyChannelRejectsInvalidLegacyProxySettings(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	settingBytes, err := common.Marshal(dto.ChannelSettings{
		Proxy: "socks5://proxy.example/legacy-path",
	})
	require.NoError(t, err)
	setting := string(settingBytes)
	origin := &model.Channel{
		Type:    constant.ChannelTypeOpenAI,
		Name:    "legacy proxy channel",
		Key:     "test-key",
		Models:  "gpt-test",
		Group:   "default",
		Setting: &setting,
	}
	require.NoError(t, db.Create(origin).Error)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Params = gin.Params{{Key: "id", Value: fmt.Sprintf("%d", origin.Id)}}
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/channel/copy", nil)

	CopyChannel(ctx)

	assert.Contains(t, recorder.Body.String(), "invalid channel settings")
	var channelCount int64
	require.NoError(t, db.Model(&model.Channel{}).Count(&channelCount).Error)
	assert.Equal(t, int64(1), channelCount)
}

func TestDeleteChannelResetsProxyCacheWhenPreReadFails(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Log{}, &model.AuditLog{}))
	service.ResetProxyClientCache()
	t.Cleanup(service.ResetProxyClientCache)

	proxyURL := "http://proxy.example:8080"
	beforeDelete, err := service.GetHttpClientWithProxy(proxyURL)
	require.NoError(t, err)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Params = gin.Params{{Key: "id", Value: "999999"}}
	ctx.Request = httptest.NewRequest(http.MethodDelete, "/api/channel/999999", nil)

	DeleteChannel(ctx)

	assert.Contains(t, recorder.Body.String(), `"success":true`)
	afterDelete, err := service.GetHttpClientWithProxy(proxyURL)
	require.NoError(t, err)
	assert.NotSame(t, beforeDelete, afterDelete)
}

func TestDeleteChannelBatchReportsAndAuditsActualDeletedCount(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Log{}, &model.AuditLog{}))
	channel := &model.Channel{Name: "existing", Key: "test-key"}
	require.NoError(t, db.Create(channel).Error)

	requestBody, err := common.Marshal(ChannelBatch{Ids: []int{channel.Id, 999999}})
	require.NoError(t, err)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodDelete, "/api/channel/batch", bytes.NewReader(requestBody))
	ctx.Request.Header.Set("Content-Type", "application/json")

	DeleteChannelBatch(ctx)

	var response struct {
		Success bool  `json:"success"`
		Data    int64 `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	assert.True(t, response.Success)
	assert.Equal(t, int64(1), response.Data)

	var auditLog model.AuditLog
	require.NoError(t, db.Order("id desc").First(&auditLog).Error)
	var auditData struct {
		Operation struct {
			Params map[string]any `json:"params"`
		} `json:"op"`
	}
	encodedAudit, err := common.Marshal(auditLog.Other)
	require.NoError(t, err)
	require.NoError(t, common.Unmarshal(encodedAudit, &auditData))
	assert.Equal(t, float64(1), auditData.Operation.Params["count"])
}

func TestSettleTestQuotaUsesTieredBilling(t *testing.T) {
	info := &relaycommon.RelayInfo{
		TieredBillingSnapshot: &billingexpr.BillingSnapshot{
			BillingMode:   "tiered_expr",
			ExprString:    `param("stream") == true ? tier("stream", p * 3) : tier("base", p * 2)`,
			ExprHash:      billingexpr.ExprHashString(`param("stream") == true ? tier("stream", p * 3) : tier("base", p * 2)`),
			GroupRatio:    1,
			EstimatedTier: "stream",
			QuotaPerUnit:  common.QuotaPerUnit,
			ExprVersion:   1,
		},
		BillingRequestInput: &billingexpr.RequestInput{
			Body: []byte(`{"stream":true}`),
		},
	}

	quota, result := settleTestQuota(info, types.PriceData{
		ModelRatio:      1,
		CompletionRatio: 2,
	}, &dto.Usage{
		PromptTokens: 1000,
	})

	require.Equal(t, 1500, quota)
	require.NotNil(t, result)
	require.Equal(t, "stream", result.MatchedTier)
}

func TestBuildTestLogOtherInjectsTieredInfo(t *testing.T) {
	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())

	info := &relaycommon.RelayInfo{
		TieredBillingSnapshot: &billingexpr.BillingSnapshot{
			BillingMode: "tiered_expr",
			ExprString:  `tier("base", p * 2)`,
		},
		ChannelMeta: &relaycommon.ChannelMeta{},
	}
	priceData := types.PriceData{
		GroupRatioInfo: types.GroupRatioInfo{GroupRatio: 1},
	}
	usage := &dto.Usage{
		PromptTokensDetails: dto.InputTokenDetails{
			CachedTokens: 12,
		},
	}

	requestRules := []billingexpr.RequestRuleTrace{{
		Cond:       `param("service_tier") == "fast"`,
		Multiplier: 2,
		Matched:    true,
	}}
	other := buildTestLogOther(ctx, info, priceData, usage, &billingexpr.TieredResult{
		MatchedTier:  "base",
		RequestRules: requestRules,
	})

	fields := other.Snapshot()
	require.Equal(t, "tiered_expr", fields["billing_mode"])
	require.Equal(t, "base", fields["matched_tier"])
	require.Equal(t, requestRules, fields["request_rules"])
	require.NotEmpty(t, fields["expr_b64"])
}

func TestResolveChannelTestUserIDUsesRequestUser(t *testing.T) {
	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Set("id", 2)

	userID, err := resolveChannelTestUserID(ctx)

	require.NoError(t, err)
	require.Equal(t, 2, userID)
}

func TestSelectChannelsForAutomaticTestPassiveRecoveryOnlyUsesAutoDisabled(t *testing.T) {
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusAutoDisabled},
		{Id: 3, Status: common.ChannelStatusManuallyDisabled},
	}

	selected := selectChannelsForAutomaticTest(channels, operation_setting.ChannelTestModePassiveRecovery)

	require.Len(t, selected, 1)
	require.Equal(t, 2, selected[0].Id)
}

func TestSelectChannelsForAutomaticTestScheduledSkipsManualDisabled(t *testing.T) {
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusAutoDisabled},
		{Id: 3, Status: common.ChannelStatusManuallyDisabled},
	}

	selected := selectChannelsForAutomaticTest(channels, operation_setting.ChannelTestModeScheduledAll)

	require.Len(t, selected, 2)
	require.Equal(t, 1, selected[0].Id)
	require.Equal(t, 2, selected[1].Id)
}

func TestSelectChannelsForAutomaticTestAutoBanOnlyUsesEligibleChannels(t *testing.T) {
	autoBanEnabled := 1
	autoBanDisabled := 0
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled, AutoBan: &autoBanEnabled},
		{Id: 2, Status: common.ChannelStatusEnabled, AutoBan: &autoBanDisabled},
		{Id: 3, Status: common.ChannelStatusAutoDisabled, AutoBan: &autoBanEnabled},
		{Id: 4, Status: common.ChannelStatusManuallyDisabled, AutoBan: &autoBanEnabled},
		{Id: 5, Status: common.ChannelStatusEnabled},
	}

	selected := selectChannelsForAutomaticTest(channels, operation_setting.ChannelTestModeAutoBanOnly)

	require.Len(t, selected, 2)
	require.Equal(t, 1, selected[0].Id)
	require.Equal(t, 3, selected[1].Id)
}

func TestRunChannelTestWorkersHonorsConfiguredConcurrency(t *testing.T) {
	originalInterval := common.RequestInterval
	common.RequestInterval = 0
	t.Cleanup(func() { common.RequestInterval = originalInterval })

	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusEnabled},
		{Id: 3, Status: common.ChannelStatusEnabled},
		{Id: 4, Status: common.ChannelStatusEnabled},
	}
	started := make(chan struct{}, len(channels))
	release := make(chan struct{})
	var active atomic.Int32
	var maxActive atomic.Int32
	progress := make([]int, 0, len(channels)+1)
	summaryResult := make(chan channelTestSummary, 1)

	go func() {
		summaryResult <- runChannelTestWorkers(
			context.Background(),
			channels,
			2,
			func(_ context.Context, _ *model.Channel) channelTestSummary {
				current := active.Add(1)
				defer active.Add(-1)
				for {
					observed := maxActive.Load()
					if current <= observed || maxActive.CompareAndSwap(observed, current) {
						break
					}
				}
				started <- struct{}{}
				<-release
				return channelTestSummary{Tested: 1, Succeeded: 1}
			},
			func(processed, _ int) {
				progress = append(progress, processed)
			},
		)
	}()

	<-started
	<-started
	select {
	case <-started:
		t.Fatal("started more channel tests than the configured concurrency")
	default:
	}
	close(release)

	summary := <-summaryResult

	assert.Equal(t, int32(2), maxActive.Load())
	assert.Equal(t, channelTestSummary{Tested: 4, Succeeded: 4}, summary)
	assert.Equal(t, []int{0, 1, 2, 3, 4}, progress)
}

func TestRunChannelTestWorkersStopsAfterCancellation(t *testing.T) {
	originalInterval := common.RequestInterval
	common.RequestInterval = 0
	t.Cleanup(func() { common.RequestInterval = originalInterval })

	ctx, cancel := context.WithCancel(context.Background())
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusEnabled},
		{Id: 3, Status: common.ChannelStatusEnabled},
		{Id: 4, Status: common.ChannelStatusEnabled},
	}
	started := make(chan struct{}, len(channels))
	progress := make([]int, 0, 1)
	summaryResult := make(chan channelTestSummary, 1)

	go func() {
		summaryResult <- runChannelTestWorkers(
			ctx,
			channels,
			2,
			func(ctx context.Context, _ *model.Channel) channelTestSummary {
				started <- struct{}{}
				<-ctx.Done()
				return channelTestSummary{Tested: 1, Succeeded: 1}
			},
			func(processed, _ int) {
				progress = append(progress, processed)
			},
		)
	}()

	<-started
	<-started
	cancel()

	summary := <-summaryResult

	select {
	case <-started:
		t.Fatal("started another channel test after cancellation")
	default:
	}
	assert.Equal(t, channelTestSummary{Tested: 2, Succeeded: 2}, summary)
	assert.Equal(t, []int{0}, progress)
}

func TestTestAllChannelsRejectsExistingActiveTask(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SystemTask{}, &model.SystemTaskLock{}))

	existing, err := model.CreateSystemTask(model.SystemTaskTypeChannelTest, nil, nil)
	require.NoError(t, err)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/channel/test", nil)

	TestAllChannels(ctx)

	require.Equal(t, http.StatusConflict, recorder.Code)
	require.Contains(t, recorder.Body.String(), existing.TaskID)
	require.Contains(t, recorder.Body.String(), "A channel test task is already running or queued")
}

func TestBenchmarkProbeUsesGroupRoutingAndPreservesPromptLimitsAndWallet(t *testing.T) {
	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
	previousRedis, previousMemory := common.RedisEnabled, common.MemoryCacheEnabled
	previousLogging, previousExport := common.LogConsumeEnabled, common.DataExportEnabled
	previousStreamingTimeout := constant.StreamingTimeout
	previousGroups := ratio_setting.GroupRatio2JSONString()
	previousModels := ratio_setting.ModelRatio2JSONString()
	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.SetDatabaseTypes(previousMainType, previousLogType)
		common.RedisEnabled, common.MemoryCacheEnabled = previousRedis, previousMemory
		common.LogConsumeEnabled, common.DataExportEnabled = previousLogging, previousExport
		constant.StreamingTimeout = previousStreamingTimeout
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(previousGroups))
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(previousModels))
	})
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Log{}, &model.Option{}))
	common.MemoryCacheEnabled, common.LogConsumeEnabled, common.DataExportEnabled = false, true, false
	constant.StreamingTimeout = 300
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"benchmark":1}`))
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"gpt-benchmark":1,"gpt-benchmark-codex":1}`))
	service.InitHttpClient()
	root := model.User{Username: "benchmark-root", Password: "unusable", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default", Quota: 123456}
	require.NoError(t, db.Create(&root).Error)

	for _, protocol := range []string{"chat", "responses"} {
		t.Run(protocol, func(t *testing.T) {
			modelName := "gpt-benchmark"
			if protocol == "responses" {
				modelName += "-codex"
			}
			type capturedRequest struct {
				path, body, authorization string
			}
			requests := make(chan capturedRequest, 1)
			var incomplete atomic.Bool
			var broken atomic.Bool
			var longOutput atomic.Bool
			var waitForCancel atomic.Bool
			started := make(chan struct{}, 1)
			release := make(chan struct{})
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				body, err := io.ReadAll(r.Body)
				if err != nil {
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				if waitForCancel.Load() {
					started <- struct{}{}
					select {
					case <-r.Context().Done():
					case <-release:
					}
					return
				}
				requests <- capturedRequest{r.URL.Path, string(body), r.Header.Get("Authorization")}
				w.Header().Set("Content-Type", "text/event-stream")
				text := "21"
				if longOutput.Load() {
					text = "<svg><text>" + strings.Repeat("x", 12000) + "</text></svg>"
				}
				encoded, _ := common.Marshal(text)
				if r.URL.Path == "/v1/chat/completions" {
					_, _ = fmt.Fprintf(w, "data: {\"id\":\"chat-test\",\"model\":\"upstream-model\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":%s,\"reasoning_content\":\"not the answer\"}}]}\n\n", encoded)
					w.(http.Flusher).Flush()
					if broken.Load() {
						return
					}
					finish := "stop"
					if incomplete.Load() {
						finish = "length"
					}
					details := `,"prompt_tokens_details":{"cached_tokens":0}`
					if longOutput.Load() {
						details = ""
					}
					_, _ = fmt.Fprintf(w, "data: {\"id\":\"chat-test\",\"model\":\"upstream-model\",\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":%q}],\"usage\":{\"prompt_tokens\":30,\"completion_tokens\":8,\"total_tokens\":38%s}}\n\ndata: [DONE]\n\n", finish, details)
					return
				}
				_, _ = fmt.Fprintf(w, "event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":%s}\n\n", encoded)
				w.(http.Flusher).Flush()
				if broken.Load() {
					return
				}
				status := "completed"
				if incomplete.Load() {
					status = "incomplete"
				}
				_, _ = fmt.Fprintf(w, "event: response.%s\ndata: {\"type\":\"response.%s\",\"response\":{\"id\":\"resp-test\",\"object\":\"response\",\"status\":%q,\"model\":\"upstream-model\",\"output\":[{\"type\":\"reasoning\",\"content\":[{\"type\":\"output_text\",\"text\":\"not the answer\"}]},{\"type\":\"message\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":%s}]}],\"usage\":{\"input_tokens\":30,\"output_tokens\":8,\"total_tokens\":38,\"input_tokens_details\":{\"cached_tokens\":20}}}}\n\n", status, status, status, encoded)
			}))
			t.Cleanup(func() {
				close(release)
				upstream.Close()
			})
			mapping, err := common.Marshal(map[string]string{modelName: "upstream-model"})
			require.NoError(t, err)
			override := `{"messages":[{"role":"user","content":"replace prompt"}],"input":"replace prompt","stream":false,"max_tokens":999999,"max_completion_tokens":999999,"max_output_tokens":999999,"n":12,"reasoning_effort":"low"}`
			channel := model.Channel{Type: constant.ChannelTypeOpenAI, Key: "benchmark-test-key", Name: protocol, Models: modelName, Group: "benchmark", BaseURL: &upstream.URL, ModelMapping: common.GetPointer(string(mapping)), ParamOverride: &override, Status: common.ChannelStatusEnabled}
			channel.Setting = common.GetPointer(`{"force_format":true}`)
			require.NoError(t, channel.Insert())
			result, err := RunBenchmarkProbe(context.Background(), "benchmark", modelName, "Configured candy prompt", 4096, "auto")
			require.NoError(t, err)
			assert.Equal(t, channel.Id, result.ChannelID)
			assert.Equal(t, "21", result.Output)
			assert.False(t, result.Truncated)
			assert.Equal(t, 30, result.InputTokens)
			assert.Equal(t, 8, result.OutputTokens)
			assert.Equal(t, protocol, result.Protocol)
			require.NotNil(t, result.TTFTMS)
			require.NotNil(t, result.CachedTokens)
			if protocol == "chat" {
				assert.Zero(t, *result.CachedTokens)
			} else {
				assert.Equal(t, 20, *result.CachedTokens)
			}
			request := <-requests
			assert.Equal(t, "Bearer benchmark-test-key", request.authorization)
			var body map[string]any
			require.NoError(t, common.UnmarshalJsonStr(request.body, &body))
			assert.Equal(t, "upstream-model", body["model"])
			assert.Equal(t, true, body["stream"])
			assert.Equal(t, "low", body["reasoning_effort"])
			assert.NotContains(t, request.body, "replace prompt")
			assert.Contains(t, request.body, "Configured candy prompt")
			assert.NotContains(t, body, "n")
			assert.NotContains(t, body, "max_tokens")
			if protocol == "chat" {
				assert.Equal(t, "/v1/chat/completions", request.path)
				assert.Equal(t, float64(4096), body["max_completion_tokens"])
				assert.NotContains(t, body, "max_output_tokens")
			} else {
				assert.Equal(t, "/v1/responses", request.path)
				assert.Equal(t, float64(4096), body["max_output_tokens"])
				assert.NotContains(t, body, "max_completion_tokens")
			}
			var user model.User
			require.NoError(t, db.First(&user, root.Id).Error)
			assert.Equal(t, root.Quota, user.Quota)
			assert.Zero(t, user.UsedQuota)
			var log model.Log
			require.NoError(t, db.Where("channel_id = ?", channel.Id).First(&log).Error)
			assert.Equal(t, "Model test", log.TokenName)
			require.NotNil(t, result.Quota)
			assert.Equal(t, log.Quota, *result.Quota)
			assert.Equal(t, "benchmark", log.Group)
			assert.Equal(t, modelName, log.ModelName)
			assert.True(t, log.IsStream)
			var before int64
			require.NoError(t, db.Model(&model.Log{}).Count(&before).Error)
			monitor, err := RunChannelMonitorProbe(context.Background(), "benchmark", modelName)
			require.NoError(t, err)
			assert.Equal(t, channel.Id, monitor.ChannelID)
			assert.Equal(t, 8, monitor.OutputTokens)
			require.NotNil(t, monitor.TTFTMS)
			request = <-requests
			assert.Contains(t, request.body, "Reply OK only.")
			assert.NotContains(t, request.body, "replace prompt")
			require.NoError(t, common.UnmarshalJsonStr(request.body, &body))
			if protocol == "chat" {
				assert.Equal(t, float64(32), body["max_completion_tokens"])
			} else {
				assert.Equal(t, float64(32), body["max_output_tokens"])
			}
			assert.NotContains(t, body, "n")
			var after int64
			require.NoError(t, db.Model(&model.Log{}).Count(&after).Error)
			assert.Equal(t, before, after, "monitor probes have separate history")
			require.NoError(t, db.First(&user, root.Id).Error)
			assert.Equal(t, root.Quota, user.Quota)
			assert.Zero(t, user.UsedQuota)

			for _, forced := range []string{"responses", "chat"} {
				fixed, err := RunBenchmarkProbe(context.Background(), "benchmark", modelName, "Configured SVG prompt", 16384, forced)
				require.NoError(t, err)
				assert.Equal(t, forced, fixed.Protocol)
				sent := <-requests
				assert.Contains(t, sent.body, "Configured SVG prompt")
				assert.NotContains(t, sent.body, "prompt_cache_key")
				if forced == "responses" {
					assert.Equal(t, "/v1/responses", sent.path)
				} else {
					assert.Equal(t, "/v1/chat/completions", sent.path)
				}
			}
			incomplete.Store(true)
			result, err = RunBenchmarkProbe(context.Background(), "benchmark", modelName, "Configured candy prompt", 4096, "auto")
			require.NoError(t, err)
			assert.True(t, result.Truncated)
			<-requests

			incomplete.Store(false)
			longOutput.Store(true)
			result, err = RunBenchmarkProbe(context.Background(), "benchmark", modelName, "Configured SVG prompt", 16384, "auto")
			require.NoError(t, err)
			assert.Equal(t, "<svg><text>"+strings.Repeat("x", 12000)+"</text></svg>", result.Output)
			if protocol == "chat" {
				assert.Nil(t, result.CachedTokens, "an omitted cache count must stay unknown even with force_format enabled")
			}
			<-requests
			broken.Store(true)
			_, err = RunBenchmarkProbe(context.Background(), "benchmark", modelName, "Configured SVG prompt", 16384, "auto")
			require.Error(t, err, "EOF without a terminal must not pass")
			<-requests
			waitForCancel.Store(true)
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			done := make(chan error, 1)
			go func() {
				_, err := RunBenchmarkProbe(ctx, "benchmark", modelName, "Configured candy prompt", 4096, "auto")
				done <- err
			}()
			select {
			case <-started:
				cancel()
			case <-ctx.Done():
				t.Fatal("upstream did not receive probe")
			}
			select {
			case err := <-done:
				require.Error(t, err)
			case <-time.After(10 * time.Second):
				t.Fatal("probe ignored context cancellation")
			}
		})
	}
	_, err := RunBenchmarkProbe(context.Background(), "missing", "gpt-benchmark", "Question", 4096, "auto")
	require.ErrorContains(t, err, "route unavailable")
}
