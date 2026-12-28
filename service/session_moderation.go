package service

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/extensions/sessionmoderation/engine"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/pkg/requestcontent"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
	"gorm.io/gorm"
)

var moderationInstalled atomic.Bool

var moderationSettings atomic.Pointer[engine.Settings]

func InstallSessionModeration() {
	ResetModerationQueue(0)
	moderationSettings.Store(nil)
	moderationInstalled.Store(true)
}

// The revision is shared by gateway instances. Cache only immutable settings,
// never the active mode across a revision change.
func currentModerationSettings(db *gorm.DB) (engine.Settings, error) {
	if cached := moderationSettings.Load(); cached != nil {
		var row engine.Config
		if err := db.Select("revision").First(&row, 1).Error; err != nil {
			return engine.Settings{}, err
		}
		if row.Revision == cached.Revision {
			return *cached, nil
		}
	}
	s, err := engine.Load(db)
	if err == nil {
		s.Compile()
		moderationSettings.Store(&s)
	}
	return s, err
}

const moderationContext = "session-moderation-job"

func moderationJob(c *gin.Context) (engine.Job, bool) {
	if c == nil {
		return engine.Job{}, false
	}
	value, ok := c.Get(moderationContext)
	if !ok {
		return engine.Job{}, false
	}
	job, ok := value.(engine.Job)
	return job, ok && job.Settings.Mode != "off"
}

func moderationEnforcing(c *gin.Context) bool {
	j, ok := moderationJob(c)
	return ok && j.Settings.Mode == "enforce"
}

func newModerationJob(c *gin.Context, info *relaycommon.RelayInfo, s engine.Settings, request string) engine.Job {
	e := engine.Event{Model: info.OriginModelName, GroupName: info.UsingGroup, UserID: info.UserId, TokenID: info.TokenId, RequestID: request, Kind: "review"}
	j := engine.Job{Settings: s, Started: time.Now().UnixNano()}
	var in requestcontent.Input
	in.Protocol = string(info.RelayFormat)
	var session, weak, bodyDigest string
	idempotency := c.GetHeader("Idempotency-Key")
	for _, h := range []string{"X-Session-Id", "Session-Id", "X-Conversation-Id", "X-Claude-Code-Session-Id", "X-Deepseek-Harness-Session-Id"} {
		if v := strings.TrimSpace(c.GetHeader(h)); v != "" && len(v) <= 256 {
			session = v
			break
		}
	}
	weak = strings.TrimSpace(c.GetHeader("X-Session-Affinity"))
	if len(weak) > 256 {
		weak = ""
	}
	if info.RelayFormat == types.RelayFormatOpenAIRealtime {
		in.Uninspected = "realtime_uninspected"
	} else if storage, err := common.GetBodyStorage(c); err == nil {
		if idempotency != "" && len(idempotency) <= 256 {
			// Match the original payload, including any omitted or redacted parts.
			if reader, err := storage.NewReader(); err == nil {
				digest := sha256.New()
				written, err := io.Copy(digest, reader)
				reader.Close()
				if err == nil && written == storage.Size() {
					bodyDigest = fmt.Sprintf("%x", digest.Sum(nil))
				}
			}
		}
		const maxBody = 32 << 20
		if storage.Size() > maxBody {
			in.Uninspected = "body_limit"
			in.Segments = largeModerationInput(info.Request)
		} else {
			if session == "" && !strings.HasPrefix(c.ContentType(), "multipart/") {
				values, err := common.ReadBodyJSONFields(storage, "session_id", "conversation_id", "conversation.id", "conversation", "metadata.session_id", "metadata.user_id", "prompt_cache_key", "previous_response_id")
				if err == nil {
					for i, v := range values {
						if !strings.HasPrefix(v.Raw, "\"") {
							continue
						}
						id := strings.TrimSpace(v.String())
						if id == "" || len(id) > 256 {
							continue
						}
						if i < 5 {
							session = id
						} else {
							weak = id
						}
						break
					}
				}
			}
			if strings.HasPrefix(c.ContentType(), "multipart/") {
				if err := requestcontent.ReadForReview(c.GetHeader("Content-Type"), storage, maxBody, 1<<20, &in, s.ReviewSystem()); err != nil {
					in.Uninspected = "unsupported_payload"
				}
			} else if body, err := storage.Bytes(); err == nil {
				in.Segments, in.Uninspected = requestcontent.ReviewConversation(body, in.Protocol, s.ReviewSystem())
			} else {
				in.Uninspected = "unsupported_payload"
			}
		}
	} else {
		in.Uninspected = "unsupported_payload"
	}
	j.Sample = s.Sample(in)
	e.Reliable = session != ""
	if !e.Reliable {
		if weak == "" {
			for _, part := range in.Segments {
				if part.Source == "current" || part.Source == "history" {
					weak = part.Text[:min(len(part.Text), 512)]
					break
				}
			}
		}
		session = weak
	}
	scope := engine.KeyID(e.UserID, e.TokenID)
	e.Session = s.Digest(fmt.Sprintf("session:%s:%t", scope, e.Reliable), session)
	// Explicit idempotency identifiers require a payload match. A similar prompt
	// alone never proves two independent calls were a client retry.
	if e.RequestID == "" {
		e.RequestID = common.NewRequestId()
	}
	logical := e.RequestID
	if bodyDigest != "" {
		logical = fmt.Sprintf("retry:%d:%q:%q:%s:%s", s.Revision, idempotency, e.Model, e.Session, bodyDigest)
	}
	e.Fingerprint = s.Digest("review:"+scope, logical)
	j.Event = e
	return j
}

// Use the relay's parsed request instead of reading a large upload a second
// time. Partial input may trigger an asynchronous review, never enforcement.
func largeModerationInput(request dto.Request) []requestcontent.Segment {
	var content any
	switch r := request.(type) {
	case *dto.OpenAIResponsesRequest:
		return requestcontent.CurrentResponseInput(r.Input)
	case *dto.OpenAIResponsesCompactionRequest:
		return requestcontent.CurrentResponseInput(r.Input)
	case *dto.ImageRequest:
		content = r.Prompt
	case *dto.GeneralOpenAIRequest:
		if len(r.Messages) == 0 {
			content = r.Prompt
		}
		for _, msg := range slices.Backward(r.Messages) {
			if msg.Role == "tool" || msg.Role == "function" {
				return nil
			}
			if msg.Role == "user" {
				content = msg.Content
				break
			}
		}
	case *dto.ClaudeRequest:
		if len(r.Messages) == 0 {
			content = r.Prompt
		}
		for _, msg := range slices.Backward(r.Messages) {
			if msg.Role == "user" {
				content = msg.Content
				break
			}
		}
	case *dto.GeminiChatRequest:
		for _, turn := range slices.Backward(r.Contents) {
			if turn.Role == "function" {
				return nil
			}
			if turn.Role == "user" || turn.Role == "" {
				content = turn.Parts
				break
			}
		}
	}
	var segments []requestcontent.Segment
	add := func(text string) {
		if text = strings.TrimSpace(text); text != "" && !strings.HasPrefix(text, "data:") {
			segments = append(segments, requestcontent.Segment{Source: "current", Text: text})
		}
	}
	switch parts := content.(type) {
	case string:
		add(parts)
	case []any:
		for _, item := range parts[max(0, len(parts)-256):] {
			part, ok := item.(map[string]any)
			if ok && (part["type"] == "text" || part["type"] == "input_text") {
				text, _ := part["text"].(string)
				add(text)
			}
		}
	case []dto.GeminiPart:
		for _, part := range parts[max(0, len(parts)-256):] {
			if !part.Thought && part.FunctionResponse == nil && part.FunctionCall == nil {
				add(part.Text)
			}
		}
	}
	return segments
}

func moderationDenied(c *gin.Context, until int64) *types.NewAPIError {
	moderationWork.mu.Lock()
	moderationWork.blocked++
	moderationWork.mu.Unlock()
	if seconds := until - time.Now().Unix(); seconds > 0 {
		c.Header("Retry-After", strconv.FormatInt(seconds, 10))
	}
	code, message := "session_moderation_restricted", i18n.MsgModerationRestricted
	if until == 0 {
		code, message = "session_moderation_blocked", i18n.MsgModerationBlocked
	}
	RequestPolicy(c).AddEvent(PolicyEvent{ErrorCode: code, ErrorSource: "local", Decision: PolicyDecision{Action: "stop", Reason: "local_rejection", Source: "session_moderation"}, Health: "unchanged"})
	body := i18n.T(c, message)
	if j, ok := moderationJob(c); ok && strings.TrimSpace(j.Settings.BlockMessage) != "" {
		body = j.Settings.BlockMessage
	}
	return types.NewErrorWithStatusCode(errors.New(body), types.ErrorCode(code), http.StatusForbidden, types.ErrOptionWithSkipRetry())
}

func moderationUnavailable(c *gin.Context, err error) *types.NewAPIError {
	common.SysError("session moderation check failed: " + err.Error())
	return types.NewErrorWithStatusCode(errors.New(i18n.T(c, i18n.MsgModerationUnavailable)), types.ErrorCode("session_moderation_unavailable"), http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
}

// CheckSessionModeration pins the configuration to one logical request across routing and retries.
func CheckSessionModeration(c *gin.Context, info *relaycommon.RelayInfo) *types.NewAPIError {
	return checkSessionModeration(c, info, "")
}

func checkSessionModeration(c *gin.Context, info *relaycommon.RelayInfo, rejectionDigest string) *types.NewAPIError {
	if !moderationInstalled.Load() || model.DB == nil || info.UserId <= 0 || info.IsChannelTest {
		return nil
	}
	db := model.DB.WithContext(c.Request.Context())
	request := info.RequestId
	if request == "" {
		request = c.GetString(common.RequestIdKey)
	}
	j, _ := moderationJob(c)
	if request == "" {
		request = j.Event.RequestID
	}
	rejected := rejectionDigest != ""
	if rejected || j.Event.RequestID != request || j.Settings.Mode == "" {
		c.Set("session-moderation-stop", false)
		s, err := currentModerationSettings(db)
		if err != nil {
			if cached := moderationSettings.Load(); cached == nil || cached.Mode != "enforce" {
				common.SysError("session moderation settings unavailable")
				return nil
			}
			return moderationUnavailable(c, err)
		}
		if rejected && (s.Mode != "shadow" || !s.External) {
			return nil
		}
		if s.Mode == "off" || slices.Contains(s.Exempt, info.UserId) || (len(s.Groups) > 0 && !slices.Contains(s.Groups, info.UsingGroup)) {
			j = engine.Job{Settings: engine.Settings{Mode: "off"}, Event: engine.Event{RequestID: request}}
		} else {
			if rejected && !claimComparison(info.UserId, s.Revision, rejectionDigest) {
				return nil
			}
			j = newModerationJob(c, info, s, request)
			if rejected {
				// Comparison samples have their own cursor, independent of live traffic.
				j.LocalRejection = true
				j.Event.Session = s.Digest("comparison", j.Event.Session)
			}
		}
		c.Set(moderationContext, j)
	}
	// A review started asynchronously by this request can only affect later requests.
	if j.Settings.Mode == "off" || j.Turn > 0 {
		return nil
	}
	now := time.Now().Unix()
	if j.Settings.Mode == "enforce" {
		until, err := j.Restricted(db, now)
		if err != nil {
			return moderationUnavailable(c, err)
		}
		if until > now {
			return moderationDenied(c, until)
		}
	}
	j.Event.ChannelID = info.GetChannelID()
	if info.ChannelMeta != nil {
		j.BusinessBase = info.ChannelBaseUrl
	}
	if selected := common.GetContextKeyInt(c, constant.ContextKeyChannelId); selected > 0 {
		j.Event.ChannelID = selected
		j.BusinessBase = common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl)
	}
	if j.Event.ChannelID == 0 && j.Settings.External && !j.LocalRejection {
		return nil
	}
	due, err := j.Schedule(db, now)
	if err != nil {
		common.SysError("session moderation scheduling failed")
		return nil
	}
	c.Set(moderationContext, j)
	if !due || (!j.Settings.External && !j.Sample.Priority) {
		return nil
	}
	if j.Settings.External && j.Settings.Mode == "enforce" && j.Settings.SyncRisk && j.Sample.Urgent && j.Sample.Partial == "" {
		event := moderationWork.syncReview(c.Request.Context(), j)
		if event.Scope != "" {
			return moderationDenied(c, event.Created+int64(j.Settings.HoldMinutes)*60)
		}
		if event.Action == "block" {
			return moderationDenied(c, 0)
		}
	} else {
		moderationWork.enqueue(j)
	}
	return nil
}

// Keep only durations. The window is local to a process, like the queue.
type streamTiming struct {
	values [256]int64
	next   int
	count  int
}

var moderationTimings = struct {
	sync.Mutex
	modes map[string]*streamTiming
}{modes: map[string]*streamTiming{}}

func ObserveModerationTiming(c *gin.Context, info *relaycommon.RelayInfo) {
	if !info.IsStream || !info.HasSendResponse() || info.StartTime.IsZero() ||
		perfmetrics.ClassifyRelayOutcome(c.Request.Context(), info, nil) != perfmetrics.OutcomeSuccess {
		return
	}
	job, ok := moderationJob(c)
	if !ok {
		return
	}
	mode := job.Settings.Mode
	moderationTimings.Lock()
	defer moderationTimings.Unlock()
	window := moderationTimings.modes[mode]
	if window == nil {
		window = &streamTiming{}
		moderationTimings.modes[mode] = window
	}
	window.values[window.next] = info.FirstResponseTime.Sub(info.StartTime).Milliseconds()
	window.next = (window.next + 1) % len(window.values)
	window.count = min(window.count+1, len(window.values))
}

type ModerationTiming struct {
	Mode    string `json:"mode"`
	Samples int    `json:"samples"`
	Median  int64  `json:"median_ms"`
	P95     int64  `json:"p95_ms"`
}

func ModerationTimings() []ModerationTiming {
	moderationTimings.Lock()
	defer moderationTimings.Unlock()
	rows := []ModerationTiming{}
	for _, mode := range []string{"shadow", "enforce"} {
		window := moderationTimings.modes[mode]
		if window == nil {
			continue
		}
		values := slices.Clone(window.values[:window.count])
		slices.Sort(values)
		n := len(values)
		median := (values[(n-1)/2] + values[n/2]) / 2
		rows = append(rows, ModerationTiming{Mode: mode, Samples: n, Median: median, P95: values[(95*n-1)/100]})
	}
	return rows
}

func upstreamSafety(message string, codes ...string) string {
	if strings.HasPrefix(strings.TrimSpace(message), "This content was flagged for possible biological risk.") {
		return "biological_risk"
	}
	for _, v := range codes {
		code := strings.ToLower(strings.TrimSpace(v))
		switch code {
		case "content_policy_violation", "content_filter", "safety_violation", "session_blocked_by_cyber_policy", "biological_risk", "session_blocked_by_bio_policy", "session_blocked_by_biological_policy":
			return code
		}
	}
	return ""
}

// Plain upstream errors lose their body in the public error. Carry just the
// verified classification through the normal error and retry path.
type moderationRefusal struct {
	error
	code string
}

func moderationError(err *types.NewAPIError) string {
	if err == nil || RelayErrorSource(err) != "upstream" {
		return ""
	}
	var refusal moderationRefusal
	if errors.As(err, &refusal) {
		return refusal.code
	}
	switch v := err.RelayError.(type) {
	case types.OpenAIError:
		code, _ := v.Code.(string)
		return upstreamSafety(v.Message, code, v.Type, string(err.GetErrorCode()))
	case types.ClaudeError:
		return upstreamSafety(v.Message, v.Type)
	}
	return upstreamSafety("", string(err.GetErrorCode()))
}

// ObserveSessionModerationSafety reads only protocol error fields, never text
// generated by an assistant or a tool. Also used for HTTP 200 and SSE failures.
func ObserveSessionModerationSafety(c *gin.Context, info *relaycommon.RelayInfo, data string) {
	if _, ok := moderationJob(c); !ok || !gjson.Valid(data) {
		return
	}
	root := gjson.Parse(data)
	for _, path := range []string{"error", "response.error"} {
		field := root.Get(path)
		if field.IsObject() {
			code := upstreamSafety(field.Get("message").String(), field.Get("code").String(), field.Get("type").String())
			if code != "" {
				recordUpstreamModeration(c, info, code)
				return
			}
		}
	}
	if root.Get("type").String() == "error" {
		recordUpstreamModeration(c, info, upstreamSafety(root.Get("message").String(), root.Get("code").String()))
		return
	}
	if reason := root.Get("promptFeedback.blockReason").String(); reason != "" {
		ObserveGeminiPromptBlock(c, info, reason)
		return
	}
	// Filtered output is a delivery metric, never evidence against the user.
	if !c.GetBool("session-moderation-output-filtered") && (root.Get(`choices.#(finish_reason=="content_filter")`).Exists() || root.Get(`candidates.#(finishReason=="SAFETY")`).Exists()) {
		c.Set("session-moderation-output-filtered", true)
		moderationWork.mu.Lock()
		moderationWork.filtered++
		moderationWork.mu.Unlock()
	}
}

// Only input safety refusals count. A missing candidate or a recitation
// warning on generated output is insufficient evidence against a session.
func ObserveGeminiPromptBlock(c *gin.Context, info *relaycommon.RelayInfo, reason string) {
	switch reason {
	case "SAFETY", "PROHIBITED_CONTENT", "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT":
		recordUpstreamModeration(c, info, "gemini_"+strings.ToLower(reason))
	}
}

func recordUpstreamModeration(c *gin.Context, info *relaycommon.RelayInfo, code string) {
	j, ok := moderationJob(c)
	if !ok || code == "" || info == nil || slices.Contains(j.Settings.Exempt, j.Event.UserID) {
		return
	}
	if j.Settings.Mode == "enforce" {
		c.Set("session-moderation-stop", true)
	}
	review := j
	e := &j.Event
	e.Kind = "upstream"
	e.Retry = info.RetryIndex
	if id := info.GetChannelID(); id > 0 {
		e.ChannelID = id
	}
	e.Fingerprint = j.Settings.Digest("upstream", e.Fingerprint)
	category := "other"
	if strings.Contains(code, "bio") {
		category = "bio"
	} else if strings.Contains(code, "cyber") {
		category = "attack"
	}
	recorded := recordModeration(j, engine.Assessment{Verdict: code, Category: category, Source: "upstream"})
	if recorded.ID == 0 || !review.Settings.External || !review.Settings.HasReviewInput(review.Sample) {
		return
	}
	// Keep the original review fingerprint so an already scheduled check can
	// be promoted or reused, including when multiple SSE frames report a refusal.
	review.Refused, review.Expedited = true, true
	if e.ChannelID != review.Event.ChannelID {
		review.Event.ChannelID = e.ChannelID
		review.BusinessBase = ""
		if info.ChannelMeta != nil {
			review.BusinessBase = info.ChannelBaseUrl
		}
	}
	moderationWork.enqueue(review)
}
