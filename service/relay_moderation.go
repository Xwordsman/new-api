package service

import (
	"strings"

	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

// CheckRelayPolicies stops at the first rejection so a rejected request never starts another review.
func CheckRelayPolicies(c *gin.Context, info *relaycommon.RelayInfo) *types.NewAPIError {
	if err := CheckRequestProtection(c, info); err != nil {
		return err
	}
	return CheckSessionModeration(c, info)
}

func ObserveRelaySafety(c *gin.Context, info *relaycommon.RelayInfo, data string) {
	// Skip ordinary streaming tokens before dispatching response events.
	if !strings.Contains(data, `"error"`) && !strings.Contains(data, `"finish_reason"`) {
		return
	}
	ObserveSessionModerationSafety(c, info, data)
	ObserveRequestProtectionSafety(c, info, data)
}
