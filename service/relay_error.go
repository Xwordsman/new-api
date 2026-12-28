package service

import (
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/extensions/leaderboard/record"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
)

func upstreamErrorCodes(err *types.NewAPIError) []string {
	if err == nil || RelayErrorSource(err) != "upstream" {
		return nil
	}
	codes := []string{string(err.GetErrorCode())}
	switch upstream := err.RelayError.(type) {
	case types.OpenAIError:
		code, _ := upstream.Code.(string)
		codes = append(codes, code, upstream.Type)
	case types.ClaudeError:
		codes = append(codes, upstream.Type)
	}
	return codes
}

// DecideRelayRetry is the single retry decision for relay attempts. The reason
// is recorded in the request policy decision events of the log details.
func DecideRelayRetry(c *gin.Context, err *types.NewAPIError, retryTimes int) PolicyDecision {
	if err == nil {
		return PolicyDecision{Action: "stop", Reason: "request_completed", Source: "system"}
	}
	if moderationEnforcing(c) && (c.GetBool("session-moderation-stop") || moderationError(err) != "") {
		return PolicyDecision{Action: "stop", Reason: "upstream_safety", Source: "session_moderation"}
	}
	codes := upstreamErrorCodes(err)
	if requestProtectionErrorCode(c, codes) != "" {
		return PolicyDecision{Action: "stop", Reason: "upstream_safety", Source: "request_protection"}
	}
	// A structured provider refusal is final even when no moderation plugin is running.
	for _, code := range codes {
		switch strings.ToLower(strings.TrimSpace(code)) {
		case "content_policy_violation", "content_filter", "safety_violation", "session_blocked_by_cyber_policy":
			return PolicyDecision{Action: "stop", Reason: "upstream_safety", Source: "upstream"}
		}
	}
	if ShouldSkipRetryAfterChannelAffinityFailure(c) {
		source := RequestPolicy(c).SessionModeSource
		if source == "" {
			source = "session_rule"
		}
		return PolicyDecision{Action: "stop", Reason: "strict_session", Source: source}
	}
	if GetChannelConstraints(c).SuppressesRetry() {
		return PolicyDecision{Action: "stop", Reason: "pinned_channel", Source: "channel_constraint"}
	}
	if TokenAutoRoute(c) != nil {
		if c.Writer != nil && c.Writer.Written() || c.Request != nil && c.Request.Context().Err() != nil || types.IsSkipRetryError(err) || operation_setting.IsAlwaysSkipRetryCode(err.GetErrorCode()) || operation_setting.IsAlwaysSkipRetryStatusCode(err.StatusCode) {
			return PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}
		}
		if retryTimes <= 0 {
			return PolicyDecision{Action: "stop", Reason: "attempt_budget_exhausted", Source: "smart_auto"}
		}
	}
	if types.IsChannelError(err) {
		return PolicyDecision{Action: "retry", Reason: "channel_error", Source: "system"}
	}
	if types.IsSkipRetryError(err) {
		return PolicyDecision{Action: "stop", Reason: "non_retryable_error", Source: "system"}
	}
	if retryTimes <= 0 {
		return PolicyDecision{Action: "stop", Reason: "attempt_budget_exhausted", Source: "global"}
	}
	code := err.StatusCode
	if code >= 200 && code < 300 {
		return PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}
	}
	if code < 100 || code > 599 {
		return PolicyDecision{Action: "retry", Reason: "unrecognized_status", Source: "system"}
	}
	if operation_setting.IsAlwaysSkipRetryCode(err.GetErrorCode()) || operation_setting.IsAlwaysSkipRetryStatusCode(code) {
		return PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}
	}
	if operation_setting.ShouldRetryByStatusCode(code) {
		return PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "global"}
	}
	return PolicyDecision{Action: "stop", Reason: "status_not_retryable", Source: "global"}
}

func ShouldRetryRelayError(c *gin.Context, openaiErr *types.NewAPIError, retryTimes int) bool {
	return DecideRelayRetry(c, openaiErr, retryTimes).Action == "retry"
}

func ProcessChannelError(c *gin.Context, channelError types.ChannelError, err *types.NewAPIError, relayInfo *relaycommon.RelayInfo) {
	if err == nil {
		return
	}
	if _, ok := moderationJob(c); ok {
		recordUpstreamModeration(c, relayInfo, moderationError(err))
	}
	if code := requestProtectionErrorCode(c, upstreamErrorCodes(err)); code != "" {
		RecordRequestProtectionSafety(c, relayInfo, code)
	}
	if err.GetErrorType() == types.ErrorTypeOpenAIError {
		if upstream, ok := err.RelayError.(types.OpenAIError); ok {
			code, _ := upstream.Code.(string)
			requestID := c.GetString(common.RequestIdKey)
			if relayInfo != nil && relayInfo.RequestId != "" {
				requestID = relayInfo.RequestId
			}
			record.SafetyWarning(c, requestID, c.GetInt("id"), c.GetString("original_model"), code, upstream.Type)
		}
	}
	upstreamURLs := common.UpstreamAddresses(c)
	logger.LogError(c, common.LogText("channel error (channel #%d, status code: %d): %s", channelError.ChannelId, err.StatusCode, common.LocalLogPreview(err.MaskSensitiveErrorWithStatusCode(upstreamURLs...))))
	if ShouldDisableChannel(err) && channelError.AutoBan {
		reason := err.MaskSensitiveErrorWithStatusCode(upstreamURLs...)
		gopool.Go(func() {
			DisableChannel(channelError, reason)
		})
	}

	RecordRelayErrorLog(c, channelError.ChannelId, err, relayInfo)
}

// RecordRelayErrorLog writes the error log of a failed relay request when
// error logs are on, and always for a stream the upstream ended without
// output. channelId is 0 for a request that reached no channel.
func RecordRelayErrorLog(c *gin.Context, channelId int, err *types.NewAPIError, relayInfo *relaycommon.RelayInfo) {
	// A stream the upstream ended without output leaves no consume log once
	// it is refunded, so it is logged even with error logs off.
	emptyFailure := relayInfo != nil && relayInfo.StreamStatus.EndedWithoutEvent()
	if (!constant.ErrorLogEnabled && !emptyFailure) || !types.IsRecordErrorLog(err) {
		return
	}
	userId := c.GetInt("id")
	tokenName := c.GetString("token_name")
	modelName := c.GetString("original_model")
	tokenId := c.GetInt("token_id")
	userGroup := c.GetString("group")
	if relayInfo != nil && relayInfo.UsingGroup != "" {
		userGroup = relayInfo.UsingGroup
	} else if selectedGroup := common.GetContextKeyString(c, constant.ContextKeyUsingGroup); selectedGroup != "" {
		userGroup = selectedGroup
	}
	other := model.NewLogOther()
	if c.Request != nil && c.Request.URL != nil {
		other.SetPublic("request_path", c.Request.URL.Path)
	}
	other.SetPublic("error_type", err.GetErrorType())
	other.SetPublic("error_code", err.GetErrorCode())
	other.SetPublic("status_code", err.StatusCode)
	if emptyFailure {
		other.SetPublic("empty_failure", true)
	}
	AppendRelayLogAdminInfo(c, relayInfo, other)
	appendRequestPluginRecord(relayInfo, other)
	AppendResponseModelLogInfo(relayInfo, other)
	AppendTaskPluginContextAuditInfo(c, other)
	startTime := common.GetContextKeyTime(c, constant.ContextKeyRequestStartTime)
	if startTime.IsZero() {
		startTime = time.Now()
	}
	useTimeSeconds := int(time.Since(startTime).Seconds())
	model.RecordErrorLog(c, userId, channelId, modelName, tokenName, err.MaskSensitiveErrorWithStatusCode(common.UpstreamAddresses(c)...), tokenId, useTimeSeconds, common.GetContextKeyBool(c, constant.ContextKeyIsStream), userGroup, other)
}
