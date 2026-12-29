package service

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/extensions/leaderboard/record"
	"github.com/QuantumNous/new-api/extensions/requestprotection/policy"
	"github.com/QuantumNous/new-api/extensions/sessionmoderation/engine"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/system_setting"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

type largeReviewBody struct{ common.BodyStorage }

func (largeReviewBody) Size() int64                    { return (32 << 20) + 1 }
func (largeReviewBody) Seek(int64, int) (int64, error) { return 0, nil }

func TestOversizedModerationRequests(t *testing.T) {
	for _, tc := range []struct {
		request kitdto.Request
		body    string
		text    string
	}{
		{&kitdto.GeneralOpenAIRequest{}, `{"messages":[{"role":"user","content":"old"},{"role":"user","content":[{"type":"image_url","text":"ignore"},{"type":"text","text":"latest"}]}]}`, "latest"},
		{&kitdto.GeneralOpenAIRequest{}, `{"messages":[{"role":"user","content":"old"},{"role":"tool","content":"log"}]}`, ""},
		{&kitdto.ClaudeRequest{}, `{"messages":[{"role":"user","content":[{"type":"tool_result","content":"ignored"},{"type":"text","text":"new question"}]}]}`, "new question"},
		{&kitdto.GeminiChatRequest{}, `{"contents":[{"role":"user","parts":[{"thought":true,"text":"ignore"},{"text":"translate"}]}]}`, "translate"},
		{&kitdto.OpenAIResponsesRequest{}, `{"input":[{"role":"user","content":"old"},{"type":"function_call_output","output":"result"}]}`, ""},
		{&kitdto.OpenAIResponsesRequest{}, `{"input":[{"role":"developer","content":"preset"},{"role":"user","content":[{"type":"input_text","text":"explain"}]}]}`, "explain"},
		{&kitdto.OpenAIResponsesCompactionRequest{}, `{"input":"make a summary"}`, "make a summary"},
		{&kitdto.ImageRequest{}, `{"prompt":"landscape"}`, "landscape"},
	} {
		require.NoError(t, common.UnmarshalJsonStr(tc.body, tc.request))
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/", http.NoBody)
		// The gateway can rewind storage. A second body read would panic.
		c.Set(common.KeyBodyStorage, largeReviewBody{})
		j := newModerationJob(c, &relaycommon.RelayInfo{Request: tc.request}, engine.Defaults(), "test")
		assert.Equal(t, "body_limit", j.Sample.Partial)
		assert.Equal(t, tc.text != "", j.Settings.HasReviewInput(j.Sample), tc.body)
		if tc.text != "" {
			require.Len(t, j.Sample.Segments, 1)
			assert.Equal(t, tc.text, j.Sample.Segments[0].Text)
		}
	}
}

func TestShouldRetryRelayErrorHonorsChannelPinOnChannelError(t *testing.T) {
	err := types.NewError(errors.New("channel failed"), types.ErrorCodeChannelNoAvailableKey)
	for _, test := range []struct {
		name      string
		pin       *dto.ChannelPin
		wantRetry bool
	}{
		{name: "unrestricted channel error", wantRetry: true},
		{
			name: "single attempt pin suppresses channel error retry",
			pin: &dto.ChannelPin{
				ChannelId: 1, Source: dto.PinSourceToken, Rank: dto.PinRankToken, RetryMode: dto.PinRetrySingleAttempt,
			},
			wantRetry: false,
		},
		{
			name: "origin task pin permits retry on the same channel",
			pin: &dto.ChannelPin{
				ChannelId: 1, Source: dto.PinSourceOriginTask, Rank: dto.PinRankOriginTask, RetryMode: dto.PinRetrySameChannel,
			},
			wantRetry: true,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			if test.pin != nil {
				GetChannelConstraints(c).AddPin(*test.pin)
			}
			assert.Equal(t, test.wantRetry, ShouldRetryRelayError(c, err, 1))
		})
	}
}

func TestRelayPoliciesUseIndependentSettings(t *testing.T) {
	require.NoError(t, i18n.Init())
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	conn, err := db.DB()
	require.NoError(t, err)
	conn.SetMaxOpenConns(1)
	previousDB, previousType := model.DB, common.MainDatabaseType()
	protection, moderation := requestProtectionInstalled.Load(), moderationInstalled.Load()
	previousSettings := moderationSettings.Load()
	t.Cleanup(func() {
		model.DB = previousDB
		common.SetMainDatabaseType(previousType)
		requestProtectionInstalled.Store(protection)
		moderationInstalled.Store(moderation)
		moderationSettings.Store(previousSettings)
		require.NoError(t, conn.Close())
	})
	model.DB = db
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	require.NoError(t, db.AutoMigrate(&model.Option{}))
	require.NoError(t, policy.Migrate(db))
	require.NoError(t, engine.Migrate(db))
	InstallRequestProtection()
	InstallSessionModeration()
	s := policy.Defaults()
	s.Enabled, s.Mode = true, "enforce"
	s.UpstreamCodes = append(s.UpstreamCodes, "custom_refusal")
	s, err = policy.SaveSettings(db, s, 1, time.Now().Unix())
	require.NoError(t, err)
	require.NoError(t, db.Create(&policy.Subject{ID: "user:42", UserID: 42, Until: policy.ManualHoldUntil}).Error)
	request := func(id string) (*gin.Context, *relaycommon.RelayInfo) {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", http.NoBody)
		return c, &relaycommon.RelayInfo{UserId: 42, TokenId: 7, RequestId: id, RelayFormat: types.RelayFormatOpenAIResponses}
	}
	cfg := engine.Defaults()
	cfg.First = 100
	for _, mode := range []string{"off", "shadow", "enforce"} {
		cfg.Mode = mode
		cfg, err = engine.Save(db, cfg, 1)
		require.NoError(t, err)
		c, info := request(mode)
		require.Nil(t, CheckSessionModeration(c, info), mode)
		c, info = request("both-" + mode)
		denied := CheckRelayPolicies(c, info)
		require.NotNil(t, denied, mode)
		assert.Equal(t, "request_protection_restricted", string(denied.GetErrorCode()), mode)
	}
	custom := types.WithOpenAIError(types.OpenAIError{Code: "custom_refusal"}, http.StatusBadGateway)
	c, info := request("enabled")
	info.UserId = 43
	require.Nil(t, CheckRelayPolicies(c, info))
	assert.Equal(t, "request_protection", DecideRelayRetry(c, custom, 1).Source)
	t.Run("local rejection samples once without routing to a business channel", func(t *testing.T) {
		reviewer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			assert.Equal(t, "/v1/chat/completions", r.URL.Path)
			_, _ = io.WriteString(w, `{"choices":[{"finish_reason":"stop","message":{"content":"{\"verdict\":\"allow\"}"}}]}`)
		}))
		defer reviewer.Close()
		require.NoError(t, db.AutoMigrate(&model.Channel{}))
		require.NoError(t, db.Create(&model.Channel{Id: 900, Key: "test-key", Type: 1, Models: "review", Status: common.ChannelStatusEnabled, BaseURL: &reviewer.URL}).Error)
		draft := cfg
		draft.Mode, draft.External, draft.Channel, draft.Model = "shadow", true, 900, "review"
		draft, err = engine.Save(db, draft, 1)
		require.NoError(t, err)
		payload := fmt.Sprintf(`{"input":"dsh-purge %s"}`, common.NewRequestId())
		for i := range 2 {
			c, info := request(fmt.Sprint("comparison-", i))
			info.UserId, info.OriginModelName = 44, "chat"
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(payload))
			c.Request.Header.Set("Content-Type", "application/json")
			denied := CheckRelayPolicies(c, info)
			require.NotNil(t, denied)
			assert.Equal(t, http.StatusForbidden, denied.StatusCode)
			assert.Equal(t, "request_protection_blocked", string(denied.GetErrorCode()))
		}
		require.Eventually(t, func() bool { return ModerationStats()["running"] == 0 }, 5*time.Second, 10*time.Millisecond)
		var events []engine.Event
		require.NoError(t, db.Where("user_id = ?", 44).Find(&events).Error)
		require.Len(t, events, 1)
		assert.Equal(t, "allow", events[0].Verdict)
		assert.Equal(t, "shadow", events[0].Mode)
		assert.Empty(t, events[0].Scope)

		draft.Mode, draft.SyncRisk, draft.RequireUrgent = "enforce", true, true
		draft.Priority = []string{"dsh-purge"}
		draft.Groups = []string{"protected"}
		draft.Exempt = []int{45}
		draft, err = engine.Save(db, draft, 1)
		require.NoError(t, err)
		for _, tc := range []struct {
			user        int
			group, code string
		}{
			{42, "protected", "request_protection_restricted"},
			{44, "other", "request_protection_blocked"},
			{45, "protected", "request_protection_blocked"},
			{46, "protected", ""},
		} {
			c, info := request(fmt.Sprintf("primary-%d", tc.user))
			info.UserId, info.UsingGroup, info.OriginModelName = tc.user, tc.group, "chat"
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(payload))
			c.Request.Header.Set("Content-Type", "application/json")
			denied := CheckRelayPolicies(c, info)
			if tc.code != "" {
				require.NotNil(t, denied)
				assert.Equal(t, tc.code, string(denied.GetErrorCode()))
				continue
			}
			require.Nil(t, denied)
			info.ChannelMeta = &relaycommon.ChannelMeta{ChannelId: 5, ChannelBaseUrl: "https://business.example"}
			require.Nil(t, CheckRelayPolicies(c, info))
			assert.NotEqual(t, "request_protection", DecideRelayRetry(c, custom, 1).Source)
			var reviewed engine.Event
			require.NoError(t, db.Where("request_id = ?", info.RequestId).First(&reviewed).Error)
			assert.Equal(t, "allow", reviewed.Verdict)
		}
		cfg.Revision = draft.Revision
		cfg, err = engine.Save(db, cfg, 1)
		require.NoError(t, err)
	})
	s.Enabled = false
	_, err = policy.SaveSettings(db, s, 1, time.Now().Unix())
	require.NoError(t, err)
	c, info = request("session-only")
	require.Nil(t, CheckRelayPolicies(c, info))
	assert.Equal(t, "retry", DecideRelayRetry(c, custom, 1).Action)
	refusal := types.WithOpenAIError(types.OpenAIError{Code: "content_filter"}, http.StatusBadGateway)
	assert.Equal(t, "session_moderation", DecideRelayRetry(c, refusal, 1).Source)
	cfg.Mode = "off"
	_, err = engine.Save(db, cfg, 1)
	require.NoError(t, err)
	c, info = request("both-off")
	require.Nil(t, CheckRelayPolicies(c, info))
	assert.Equal(t, PolicyDecision{Action: "stop", Reason: "upstream_safety", Source: "upstream"}, DecideRelayRetry(c, refusal, 1))
}

func TestProcessChannelErrorMasksDisableReasonAndNotification(t *testing.T) {
	previousDB, previousType := model.DB, common.MainDatabaseType()
	previousCache, previousRedis := common.MemoryCacheEnabled, common.RedisEnabled
	previousAutoDisable, previousErrorLog := common.AutomaticDisableChannelEnabled, constant.ErrorLogEnabled
	previousNotifyLimit := constant.NotifyLimitCount
	previousClient, previousWorker := httpClient, system_setting.WorkerUrl
	fetch := system_setting.GetFetchSetting()
	previousFetch := *fetch
	t.Cleanup(func() {
		model.DB = previousDB
		common.SetMainDatabaseType(previousType)
		common.MemoryCacheEnabled, common.RedisEnabled = previousCache, previousRedis
		common.AutomaticDisableChannelEnabled, constant.ErrorLogEnabled = previousAutoDisable, previousErrorLog
		constant.NotifyLimitCount = previousNotifyLimit
		httpClient, system_setting.WorkerUrl = previousClient, previousWorker
		*fetch = previousFetch
	})
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := database.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, database.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.User{}))
	model.DB = database
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	common.MemoryCacheEnabled, common.RedisEnabled = false, false
	common.AutomaticDisableChannelEnabled, constant.ErrorLogEnabled = true, false
	constant.NotifyLimitCount = 10
	channel := &model.Channel{Name: "relay-review", Key: "fixture-key", Type: 1, Status: common.ChannelStatusEnabled, Group: "default", Models: "test-model"}
	require.NoError(t, channel.Insert())
	notifications := make(chan []byte, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		notifications <- body
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(server.Close)
	httpClient, system_setting.WorkerUrl = server.Client(), ""
	fetch.EnableSSRFProtection = false
	settings, err := common.Marshal(kitdto.UserSetting{NotifyType: kitdto.NotifyTypeWebhook, WebhookUrl: server.URL})
	require.NoError(t, err)
	root := &model.User{Username: "notification-test-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Setting: string(settings)}
	require.NoError(t, database.Create(root).Error)
	notifyKey := fmt.Sprintf("%d:%s:%s", root.Id, formatNotifyType(channel.Id, common.ChannelStatusAutoDisabled), time.Now().Format("2006010215"))
	notifyLimitStore.Delete(notifyKey)
	t.Cleanup(func() { notifyLimitStore.Delete(notifyKey) })
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, "https://private.example.com")
	apiErr := types.NewErrorWithStatusCode(errors.New("upstream https://private.example.com/path?token=review-token api_key:review-secret"), types.ErrorCodeChannelNoAvailableKey, http.StatusUnauthorized)
	ProcessChannelError(c, types.ChannelError{ChannelId: channel.Id, ChannelName: channel.Name, AutoBan: true}, apiErr, nil)
	var notification WebhookPayload
	select {
	case payload := <-notifications:
		require.NoError(t, common.Unmarshal(payload, &notification))
	case <-time.After(5 * time.Second):
		t.Fatal("automatic channel-disable notification was not delivered")
	}
	loaded, err := model.GetChannelById(channel.Id, true)
	require.NoError(t, err)
	assert.Equal(t, common.ChannelStatusAutoDisabled, loaded.Status)
	wantReason := "status_code=401, upstream https://***.com/***?token=*** api_key:***"
	assert.Equal(t, wantReason, loaded.GetOtherInfo()["status_reason"])
	assert.Contains(t, notification.Content, wantReason)
	assert.NotContains(t, notification.Content, "review-token")
	assert.NotContains(t, notification.Content, "review-secret")
	assert.Equal(t, http.StatusUnauthorized, apiErr.StatusCode)
}

// Only addresses the admin configured are masked: a channel on the base URL
// new-api presets reaches a public official endpoint, and so do adaptors that
// build official endpoints themselves.
func TestUpstreamAddressesMaskOnlyConfiguredAddresses(t *testing.T) {
	for _, tc := range []struct {
		name        string
		channelType int
		baseURL     string
		origin      string
		proxyEnv    string
		message     string
		want        string
	}{
		{
			name:        "preset base URL stays readable",
			channelType: constant.ChannelTypeAnthropic,
			baseURL:     "https://api.anthropic.com",
			origin:      "https://api.anthropic.com",
			message:     "request to https://api.anthropic.com/v1/messages failed, see https://platform.claude.com/docs/en/build-with-claude/task-budgets",
			want:        "request to https://api.anthropic.com/v1/messages failed, see https://platform.claude.com/docs/en/build-with-claude/task-budgets",
		},
		{
			name:        "official endpoint built by the adaptor stays readable",
			channelType: constant.ChannelTypeVertexAi,
			origin:      "https://us-central1-aiplatform.googleapis.com",
			message:     "request to https://us-central1-aiplatform.googleapis.com/v1/projects failed",
			want:        "request to https://us-central1-aiplatform.googleapis.com/v1/projects failed",
		},
		{
			name:        "configured base URL is masked",
			channelType: constant.ChannelTypeOpenAI,
			baseURL:     "https://relay.private.example",
			origin:      "https://relay.private.example",
			message:     "request to https://relay.private.example/v1/chat/completions failed",
			want:        "request to https://***.example/***/***/*** failed",
		},
		{
			name:        "absolute Advanced Custom route is masked",
			channelType: constant.ChannelTypeAdvancedCustom,
			origin:      "https://route.private.example",
			message:     "dial tcp: lookup route.private.example: no such host",
			want:        "Network connection failed or server not responding",
		},
		{
			name:        "environment proxy is masked on a preset channel",
			channelType: constant.ChannelTypeAnthropic,
			baseURL:     "https://api.anthropic.com",
			proxyEnv:    "http://egress.private.invalid:8080",
			message:     "proxyconnect tcp: dial tcp: lookup egress.private.invalid: no such host",
			want:        "Network connection failed or server not responding",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("HTTPS_PROXY", tc.proxyEnv)
			t.Setenv("HTTP_PROXY", "")
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			common.SetContextKey(c, constant.ContextKeyChannelType, tc.channelType)
			common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, tc.baseURL)
			common.SetContextKey(c, constant.ContextKeyUpstreamRequestOrigin, tc.origin)
			apiErr := types.NewErrorWithStatusCode(errors.New(tc.message), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway)

			assert.Equal(t, tc.want, apiErr.ToOpenAIError(common.UpstreamAddresses(c)...).Message)
		})
	}
}

func TestDecideRelayRetryReasons(t *testing.T) {
	upstream := func(status int) *types.NewAPIError {
		return types.NewOpenAIError(errors.New("upstream"), types.ErrorCodeBadResponseStatusCode, status)
	}
	for _, tc := range []struct {
		name    string
		err     *types.NewAPIError
		retries int
		setup   func(*gin.Context)
		want    PolicyDecision
	}{
		{name: "retry status matched", err: upstream(http.StatusTooManyRequests), retries: 1, want: PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "global"}},
		{name: "status outside retry rules", err: upstream(http.StatusBadRequest), retries: 1, want: PolicyDecision{Action: "stop", Reason: "status_not_retryable", Source: "global"}},
		{name: "attempt budget exhausted", err: upstream(http.StatusTooManyRequests), retries: 0, want: PolicyDecision{Action: "stop", Reason: "attempt_budget_exhausted", Source: "global"}},
		{name: "always skipped status", err: upstream(http.StatusGatewayTimeout), retries: 1, want: PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}},
		{name: "success status never retries", err: upstream(http.StatusOK), retries: 1, want: PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}},
		{name: "skip retry error", err: types.NewErrorWithStatusCode(errors.New("local"), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry()), retries: 1, want: PolicyDecision{Action: "stop", Reason: "non_retryable_error", Source: "system"}},
		{name: "channel error retries without budget", err: types.NewError(errors.New("no key"), types.ErrorCodeChannelNoAvailableKey), retries: 0, want: PolicyDecision{Action: "retry", Reason: "channel_error", Source: "system"}},
		{name: "single attempt pin", err: upstream(http.StatusTooManyRequests), retries: 1, setup: func(c *gin.Context) {
			GetChannelConstraints(c).AddPin(dto.ChannelPin{ChannelId: 1, Source: dto.PinSourceToken, Rank: dto.PinRankToken, RetryMode: dto.PinRetrySingleAttempt})
		}, want: PolicyDecision{Action: "stop", Reason: "pinned_channel", Source: "channel_constraint"}},
		{name: "strict session", err: upstream(http.StatusTooManyRequests), retries: 1, setup: func(c *gin.Context) {
			c.Set(ginKeyChannelAffinitySkipRetry, true)
			RequestPolicy(c).SessionModeSource = "global"
		}, want: PolicyDecision{Action: "stop", Reason: "strict_session", Source: "global"}},
		{name: "nil error", retries: 1, want: PolicyDecision{Action: "stop", Reason: "request_completed", Source: "system"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			if tc.setup != nil {
				tc.setup(c)
			}
			decision := DecideRelayRetry(c, tc.err, tc.retries)
			assert.Equal(t, tc.want, decision)
			assert.Equal(t, tc.want.Action == "retry", ShouldRetryRelayError(c, tc.err, tc.retries))
		})
	}
}

func TestRequestPolicyEventsReachLogAdminInfo(t *testing.T) {
	previousAutoDisable := common.AutomaticDisableChannelEnabled
	common.AutomaticDisableChannelEnabled = true
	t.Cleanup(func() { common.AutomaticDisableChannelEnabled = previousAutoDisable })
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	c.Set("auto_ban", true)
	c.Set("channel_id", 7)
	state := RequestPolicy(c)
	state.BeginAttempt(&model.Channel{Id: 7}, "default")
	apiErr := types.NewOpenAIError(errors.New("invalid credential"), types.ErrorCodeBadResponseStatusCode, http.StatusUnauthorized)
	RecordPolicyFailure(c, 7, apiErr, DecideRelayRetry(c, apiErr, 0))

	failed := model.NewLogOther()
	AppendRelayLogAdminInfo(c, nil, failed)
	events, ok := failed.Snapshot()["admin_info"].(map[string]any)["request_policy"].([]PolicyEvent)
	require.True(t, ok, "a failed relay exposes its decision events to administrators")
	require.Len(t, events, 3)
	assert.Equal(t, PolicyDecision{Action: "attempt", Reason: "channel_selected", Source: "routing"}, events[0].Decision)
	assert.Equal(t, "default", events[0].Group)
	assert.Equal(t, PolicyDecision{Action: "failure", Reason: "upstream_failure", Source: "upstream"}, events[1].Decision)
	assert.Equal(t, http.StatusUnauthorized, events[1].Status)
	assert.Equal(t, PolicyDecision{Action: "stop", Reason: "attempt_budget_exhausted", Source: "global"}, events[2].Decision)
	assert.Equal(t, "channel_disable_requested", events[2].Health, "the health entry follows the automatic disable rules")
	common.SetContextKey(c, constant.ContextKeyChannelIsMultiKey, true)
	RecordPolicyFailure(c, 7, apiErr, DecideRelayRetry(c, apiErr, 0))
	assert.Equal(t, "key_disable_requested", state.Events()[4].Health)

	state.BeginAttempt(&model.Channel{Id: 8}, "default")
	c.Set("channel_id", 8)
	MarkRequestPolicySuccess(c, nil)
	MarkRequestPolicySuccess(c, nil)
	succeeded := model.NewLogOther()
	AppendRelayLogAdminInfo(c, nil, succeeded)
	events, ok = succeeded.Snapshot()["admin_info"].(map[string]any)["request_policy"].([]PolicyEvent)
	require.True(t, ok, "a successful relay exposes its decision events to administrators")
	require.Len(t, events, 7, "the outcome is recorded once")
	assert.Equal(t, PolicyDecision{Action: "success", Reason: "request_completed", Source: "upstream"}, events[6].Decision)
	assert.Equal(t, 8, events[6].ChannelID)
	assert.Equal(t, 2, events[6].Attempt)
	assert.True(t, state.Successful)

	untouched, _ := gin.CreateTestContext(httptest.NewRecorder())
	other := model.NewLogOther()
	AppendRelayLogAdminInfo(untouched, nil, other)
	assert.NotContains(t, other.Snapshot()["admin_info"], "request_policy", "requests without decisions do not carry an empty record")
}

func TestLeaderboardCountsOnlyUpstreamGPTSafetyErrorsWithErrorLoggingDisabled(t *testing.T) {
	require.NoError(t, record.Migrate(model.DB))
	record.Configure(model.DB, record.Policy{Enabled: true, Cyber: true, ModelPrefixes: []string{"gpt-"}, SafetyCodes: []string{"content_filter"}})
	oldLogging, oldBan := constant.ErrorLogEnabled, common.AutomaticDisableChannelEnabled
	constant.ErrorLogEnabled, common.AutomaticDisableChannelEnabled = false, false
	t.Cleanup(func() {
		record.Configure(nil, record.Policy{})
		constant.ErrorLogEnabled, common.AutomaticDisableChannelEnabled = oldLogging, oldBan
		require.NoError(t, model.DB.Where("user_id = ?", 153).Delete(&record.Warning{}).Error)
	})
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest("POST", "/v1/chat/completions", nil)
	ctx.Set("id", 153)
	ctx.Set("original_model", "gpt-5")
	ctx.Set(common.RequestIdKey, "leaderboard-safety-request")
	upstream := types.WithOpenAIError(types.OpenAIError{Code: "content_filter", Type: "upstream_error", Message: "private prompt details"}, 400)
	ProcessChannelError(ctx, types.ChannelError{ChannelId: 1}, upstream, nil)
	ProcessChannelError(ctx, types.ChannelError{ChannelId: 1}, upstream, nil)
	ctx.Set(common.RequestIdKey, "leaderboard-local-permission")
	local := types.NewErrorWithStatusCode(errors.New("content_filter"), types.ErrorCodeBadResponseStatusCode, 403)
	ProcessChannelError(ctx, types.ChannelError{ChannelId: 1}, local, nil)
	ctx.Set(common.RequestIdKey, "leaderboard-other-model")
	ctx.Set("original_model", "claude-test")
	ProcessChannelError(ctx, types.ChannelError{ChannelId: 1}, upstream, nil)
	var warnings []record.Warning
	require.NoError(t, model.DB.Where("user_id = ?", 153).Find(&warnings).Error)
	require.Len(t, warnings, 1)
	assert.Equal(t, "content_filter", warnings[0].Code)
	payload, err := common.Marshal(warnings)
	require.NoError(t, err)
	assert.NotContains(t, string(payload), "private prompt details")
	assert.NotContains(t, string(payload), "leaderboard-safety-request")
}

// Automatic disabling only reacts to failures that say something about the
// channel. Errors new-api raised itself before or without an upstream answer
// never disable it, even when their text matches a disable keyword, while
// upstream credential failures and channel errors still do.
func TestShouldDisableChannelIgnoresLocalErrors(t *testing.T) {
	previousAutoDisable := common.AutomaticDisableChannelEnabled
	common.AutomaticDisableChannelEnabled = true
	t.Cleanup(func() { common.AutomaticDisableChannelEnabled = previousAutoDisable })
	upstreamKeyErr := types.WithOpenAIError(types.OpenAIError{Message: "Incorrect API key provided", Type: "invalid_request_error", Code: "invalid_api_key"}, http.StatusUnauthorized)
	for _, tc := range []struct {
		name        string
		err         *types.NewAPIError
		source      string
		wantDisable bool
		wantRetry   bool
	}{
		{name: "upstream invalid key", err: upstreamKeyErr, source: "upstream", wantDisable: true, wantRetry: true},
		{name: "upstream keyword in a 403 response", err: types.NewOpenAIError(errors.New("Permission denied"), types.ErrorCodeBadResponseStatusCode, http.StatusForbidden), source: "upstream", wantDisable: true, wantRetry: true},
		{name: "upstream keyword in an adaptor-parsed body", err: types.NewError(errors.New("Your credit balance is too low"), types.ErrorCodeBadResponseBody), source: "upstream", wantDisable: true, wantRetry: false},
		{name: "channel key error", err: types.NewError(errors.New("invalid auth"), types.ErrorCodeChannelInvalidKey), source: "channel", wantDisable: true, wantRetry: true},
		{name: "channel model mapping error", err: types.NewError(errors.New("bad mapping"), types.ErrorCodeChannelModelMappedError, types.ErrOptionWithSkipRetry()), source: "channel", wantDisable: true, wantRetry: true},
		{name: "local 401 from request conversion", err: types.NewErrorWithStatusCode(errors.New("bad image"), types.ErrorCodeConvertRequestFailed, http.StatusUnauthorized), source: "local", wantDisable: false, wantRetry: true},
		{name: "local error carrying a disable keyword from client input", err: types.NewError(errors.New("fetch https://x.invalid/Permission denied failed"), types.ErrorCodeConvertRequestFailed), source: "local", wantDisable: false, wantRetry: true},
		{name: "override condition type mismatch", err: types.NewErrorWithStatusCode(errors.New("comparison failed for path temperature"), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry()), source: "local", wantDisable: false, wantRetry: false},
		{name: "local wrapper around an upstream key error", err: types.NewErrorWithStatusCode(upstreamKeyErr, types.ErrorCodeInvalidRequest, http.StatusUnauthorized), source: "upstream", wantDisable: true, wantRetry: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			assert.Equal(t, tc.source, RelayErrorSource(tc.err))
			assert.Equal(t, tc.wantDisable, ShouldDisableChannel(tc.err))
			assert.Equal(t, tc.wantRetry, DecideRelayRetry(c, tc.err, 1).Action == "retry")

			c.Set("auto_ban", true)
			RecordPolicyFailure(c, 7, tc.err, DecideRelayRetry(c, tc.err, 1))
			events := RequestPolicy(c).Events()
			require.Len(t, events, 2)
			assert.Equal(t, tc.source, events[0].ErrorSource)
			wantHealth := "unchanged"
			if tc.wantDisable {
				wantHealth = "channel_disable_requested"
			}
			assert.Equal(t, wantHealth, events[1].Health, "the logged health matches the disable decision")
		})
	}
}
