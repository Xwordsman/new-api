package common

import (
	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/groupdiscount"
)

// Use the pricing identity, shared by all channels and reasoning suffixes.
func (info *RelayInfo) SelectedServiceTier() groupdiscount.ServiceTier {
	switch info.Request.(type) {
	case *dto.GeneralOpenAIRequest, *dto.OpenAIResponsesRequest, *dto.OpenAIResponsesCompactionRequest, *dto.ClaudeRequest:
		return info.GroupServiceTiers.Resolve(info.UsingGroup, info.GetBillingModelName(), info.ClientServiceTier)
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

// Apply the group rule last so an override cannot send a different tier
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
