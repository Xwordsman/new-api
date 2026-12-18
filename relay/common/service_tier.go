package common

import (
	"github.com/MoeForge/moego/ojson"
	host "github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/groupdiscount"
	"github.com/gin-gonic/gin"
)

// Use the pricing identity, shared by all channels and reasoning suffixes.
func (info *RelayInfo) SelectedServiceTier() groupdiscount.ServiceTier {
	if info.selectedTier != nil {
		return *info.selectedTier
	}
	return info.serviceTier(nil, 0)
}

// Freeze the channel decision for the entire attempt, including settlement.
func (info *RelayInfo) SelectChannelTier(c *gin.Context) {
	if c == nil {
		return
	}
	settings, _ := host.GetContextKeyType[dto.ChannelOtherSettings](c, constant.ContextKeyChannelOtherSetting)
	tier := info.serviceTier(settings.GPTAcceleration, host.GetContextKeyInt(c, constant.ContextKeyChannelId))
	info.selectedTier = &tier
}

func (info *RelayInfo) serviceTier(policy *dto.GPTAcceleration, channelID int) groupdiscount.ServiceTier {
	switch info.Request.(type) {
	case *dto.GeneralOpenAIRequest, *dto.OpenAIResponsesRequest, *dto.OpenAIResponsesCompactionRequest, *dto.ClaudeRequest:
		return info.GroupServiceTiers.ForChannel(info.UsingGroup, info.GetBillingModelName(), info.ClientServiceTier, policy, channelID)
	}
	return groupdiscount.ServiceTier{}
}

// Rebuild from the original client value when retries change the group.
func (info *RelayInfo) ApplyServiceTierEstimate(input *billingexpr.RequestInput) {
	tier := info.SelectedServiceTier()
	if tier.Managed {
		input.ServiceTier = tier.Billable(tier.Forwarded)
		// Preserve the original spelling in the frozen billing input.
		if input.ServiceTier == "priority" && info.ClientServiceTier == "fast" {
			input.ServiceTier = "fast"
		}
	} else if input.ManagedServiceTier {
		input.ServiceTier = tier.Billable(info.ClientServiceTier)
	}
	input.ManagedServiceTier = tier.Managed
}

// Apply the channel policy last so an override cannot send a different tier
// from the one reserved for this attempt. Keep the incoming body replayable.
func (info *RelayInfo) ApplyOutboundServiceTier(body []byte) ([]byte, error) {
	tier := info.SelectedServiceTier()
	if !tier.Managed {
		return body, nil
	}
	doc := ojson.NewDoc(body)
	var err error
	if tier.Forwarded == "" {
		err = DeleteJSONMember(doc, "service_tier")
	} else {
		err = SetJSONMember(doc, "", "service_tier", tier.Forwarded)
	}
	return doc.Bytes(), err
}
