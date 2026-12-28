package service

import (
	"fmt"
	"strings"
	"sync"
	"time"

	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/samber/hot"
)

var comparisonSamples = hot.NewHotCache[string, bool](hot.LRU, 4096).WithTTL(10 * time.Minute).Build()
var comparisonMu sync.Mutex

// Sample a burst of identical local rejections once per user and policy revision.
func claimComparison(user int, revision int64, digest string) bool {
	if digest == "" {
		return false
	}
	key := fmt.Sprintf("%d:%d:%s", revision, user, digest)
	comparisonMu.Lock()
	defer comparisonMu.Unlock()
	if comparisonSamples.Has(key) {
		return false
	}
	comparisonSamples.Set(key, true)
	return true
}

func CheckRelayPolicies(c *gin.Context, info *relaycommon.RelayInfo) *types.NewAPIError {
	if err := CheckRequestProtection(c, info); err != nil {
		if digest := c.GetString("request-protection-blocked-digest"); err.GetErrorCode() == "request_protection_blocked" && digest != "" {
			checkSessionModeration(c, info, digest)
		}
		return err
	}
	return CheckSessionModeration(c, info)
}

func ObserveRelaySafety(c *gin.Context, info *relaycommon.RelayInfo, data string) {
	// Skip ordinary streaming tokens before dispatching response events.
	hasError := strings.Contains(data, `"error"`)
	if hasError || strings.Contains(data, `"promptFeedback"`) || strings.Contains(data, `"content_filter"`) || strings.Contains(data, `"finishReason"`) {
		ObserveSessionModerationSafety(c, info, data)
	}
	if hasError || strings.Contains(data, `"finish_reason"`) {
		ObserveRequestProtectionSafety(c, info, data)
	}
}
