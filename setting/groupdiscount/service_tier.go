package groupdiscount

import (
	"errors"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/relayconvert/reasoning"
)

// Groups without a rule forward client-selected GPT acceleration at model rates.
type ServiceTierRule struct {
	Group           string            `json:"group"`
	Mode            string            `json:"mode"`
	ForceFast       bool              `json:"force_fast,omitempty"`
	ForceUltraFast  bool              `json:"force_ultrafast,omitempty"`
	FreeFast        bool              `json:"free_fast"`
	FreeUltraFast   bool              `json:"free_ultrafast"`
	UltraFastModels []string          `json:"ultrafast_models"`
	StandardModels  []string          `json:"standard_models"`
	ModelTiers      map[string]string `json:"model_tiers,omitempty"`
}

// A new forced tier defaults to the group base rate. Preserve explicit fee
// choices and the paid defaults of rules saved before independent switches.
func (rule *ServiceTierRule) UnmarshalJSON(data []byte) error {
	type plain ServiceTierRule
	var input struct {
		plain
		FreeFast      *bool `json:"free_fast"`
		FreeUltraFast *bool `json:"free_ultrafast"`
	}
	if err := common.Unmarshal(data, &input); err != nil {
		return err
	}
	*rule = ServiceTierRule(input.plain)
	rule.FreeFast = rule.ForceFast
	rule.FreeUltraFast = rule.ForceUltraFast
	if input.FreeFast != nil {
		rule.FreeFast = *input.FreeFast
	}
	if input.FreeUltraFast != nil {
		rule.FreeUltraFast = *input.FreeUltraFast
	}
	return nil
}

type ServiceTiers struct {
	rules map[string]ServiceTierRule
}

func IndexServiceTiers(rules []ServiceTierRule) (ServiceTiers, error) {
	index := ServiceTiers{rules: make(map[string]ServiceTierRule, len(rules))}
	for _, rule := range rules {
		if rule.Group == "" || rule.Group == "auto" || strings.TrimSpace(rule.Group) != rule.Group ||
			utf8.RuneCountInString(rule.Group) > 128 || !slices.Contains([]string{"client", "fast", "ultrafast", "auto"}, rule.Mode) {
			return ServiceTiers{}, errors.New("invalid group service tier")
		}
		if rule.Mode == "auto" {
			if len(rule.UltraFastModels) > 0 || len(rule.StandardModels) > 0 {
				return ServiceTiers{}, errors.New("automatic acceleration cannot use manual model lists")
			}
		} else if rule.ForceFast || rule.ForceUltraFast {
			return ServiceTiers{}, errors.New("independent tier switches require automatic acceleration")
		}
		if _, exists := index.rules[rule.Group]; exists {
			return ServiceTiers{}, errors.New("duplicate group service tier")
		}
		seen := make(map[string]bool)
		for _, list := range [][]string{rule.UltraFastModels, rule.StandardModels} {
			for _, model := range list {
				if !strings.HasPrefix(model, "gpt-") || len(model) <= 4 || len(model) > 256 ||
					strings.ContainsAny(model, " \t\r\n,*@") || seen[model] {
					return ServiceTiers{}, errors.New("invalid or conflicting GPT model service tier")
				}
				seen[model] = true
			}
		}
		for model, tier := range rule.ModelTiers {
			if model == "" || GPTServiceTierModel(model) != model || !slices.Contains([]string{"standard", "priority", "ultrafast"}, tier) {
				return ServiceTiers{}, errors.New("invalid GPT model tier limit")
			}
		}
		index.rules[rule.Group] = rule
	}
	return index, nil
}

type ServiceTier struct {
	Managed                 bool
	Forwarded               string
	freeFast, freeUltraFast bool
	requested               string
}

// GPTServiceTierModel shares the same text model family between the settings
// catalog and relay, including dated releases and reasoning variants.
func GPTServiceTierModel(model string) string {
	if !strings.HasPrefix(model, "gpt-") {
		return ""
	}
	if strings.Contains(model, "@") {
		model = reasoning.ParseModelModifiers(model).Base
	}
	_, model = reasoning.ParseOpenAIReasoningEffortFromModelSuffix(model, nil)
	if i := len(model) - len(time.DateOnly) - 1; i > 0 && model[i] == '-' {
		if _, err := time.Parse(time.DateOnly, model[i+1:]); err == nil {
			model = model[:i]
		}
	}
	if len(model) <= 4 || len(model) > 256 || strings.ContainsAny(model, " \t\r\n,*@/") {
		return ""
	}
	for part := range strings.SplitSeq(model, "-") {
		switch part {
		case "image", "audio", "realtime", "tts", "transcribe", "embedding", "video":
			return ""
		}
	}
	return model
}

func (rule ServiceTierRule) Fees() dto.GPTTierFees {
	return dto.GPTTierFees{ChargeFast: !rule.FreeFast, ChargeUltraFast: !rule.FreeUltraFast}
}

func (r *Runtime) TierRules() ServiceTiers {
	if state := r.current.Load(); state != nil {
		return state.serviceTiers
	}
	return ServiceTiers{}
}

func (tiers ServiceTiers) Rule(group string) (ServiceTierRule, bool) {
	rule, ok := tiers.rules[group]
	return rule, ok
}

func (rule ServiceTierRule) ForwardMode() string {
	switch {
	case rule.ForceUltraFast || rule.Mode == "ultrafast":
		return "ultrafast"
	case rule.ForceFast || rule.Mode == "fast":
		return "fast"
	default:
		return "client"
	}
}

func (tiers ServiceTiers) Resolve(group, model, requested string) ServiceTier {
	return tiers.ForChannel(group, model, requested, nil, 0)
}

func (tiers ServiceTiers) ForChannel(group, model, requested string, policy *dto.GPTAcceleration, channelID int) ServiceTier {
	family := GPTServiceTierModel(model)
	if family == "" {
		return ServiceTier{}
	}
	rule, configured := tiers.rules[group]
	mode := rule.ForwardMode()
	if policy != nil {
		mode = policy.Mode
		if !configured {
			rule.FreeFast, rule.FreeUltraFast = !policy.ChargeFast, !policy.ChargeUltraFast
		}
		if policy.Resolutions[group].Action == "backup" {
			mode = "standard"
		}
	} else if !configured && requested != "fast" && requested != "priority" && requested != "ultrafast" {
		return ServiceTier{}
	}
	tier := ServiceTier{Managed: true, Forwarded: requested, requested: requested, freeFast: rule.FreeFast, freeUltraFast: rule.FreeUltraFast}
	switch mode {
	case "standard":
		tier.Forwarded = ""
	case "fast":
		tier.Forwarded = "priority"
	case "ultrafast":
		tier.Forwarded = "ultrafast"
	}
	if tier.Forwarded == "fast" {
		tier.Forwarded = "priority"
	}
	// Only legacy channels retain explicitly configured limits. New policies
	// learn capabilities from definitive rejections, including for new models.
	if policy == nil {
		limit, explicit := rule.ModelTiers[family]
		if limit == "standard" || !explicit && slices.Contains(rule.StandardModels, model) {
			tier.Forwarded = ""
		} else if tier.Forwarded == "ultrafast" && (limit == "priority" || !explicit && len(rule.UltraFastModels) > 0 && !slices.Contains(rule.UltraFastModels, model)) {
			tier.Forwarded = "priority"
		}
	}
	if channelID > 0 {
		tier.Forwarded = supportedTier(channelID, model, tier.Forwarded)
	}
	return tier
}

// Forced upgrades are complimentary. Both the user's choice and the actual
// upstream tier cap the surcharge, including when a free UF falls back to Fast.
func (tier ServiceTier) Billable(value string) string {
	if tier.Managed {
		switch tier.requested {
		case "fast", "priority":
			if tier.freeFast {
				return ""
			}
			if value == "ultrafast" {
				value = "priority"
			}
		case "ultrafast":
			if tier.freeUltraFast {
				return ""
			}
		default:
			return ""
		}
		if tier.Forwarded == "priority" && value == "ultrafast" {
			value = "priority"
		}
		if tier.Forwarded != "priority" && tier.Forwarded != "ultrafast" {
			return ""
		}
		if tier.Forwarded == "ultrafast" && tier.freeUltraFast {
			return ""
		}
	}
	switch value {
	case "fast", "priority":
		if !tier.freeFast {
			return value
		}
	case "ultrafast":
		if !tier.freeUltraFast {
			return value
		}
	}
	return ""
}

type rejectedTier struct {
	channelID   int
	model, tier string
}

var rejectionMu sync.RWMutex
var rejections = make(map[rejectedTier]time.Time)

func RejectTier(channelID int, model, tier string) {
	if channelID <= 0 {
		return
	}
	rejectionMu.Lock()
	defer rejectionMu.Unlock()
	if len(rejections) >= 8192 {
		now := time.Now()
		for k, until := range rejections {
			if !now.Before(until) {
				delete(rejections, k)
			}
		}
		if len(rejections) >= 8192 {
			for k := range rejections {
				delete(rejections, k)
				break
			}
		}
	}
	rejections[rejectedTier{channelID, model, tier}] = time.Now().Add(6 * time.Hour)
}

func supportedTier(channelID int, model, tier string) string {
	rejectionMu.RLock()
	defer rejectionMu.RUnlock()
	now := time.Now()
	if tier == "ultrafast" && now.Before(rejections[rejectedTier{channelID, model, tier}]) {
		tier = "priority"
	}
	if tier == "priority" && now.Before(rejections[rejectedTier{channelID, model, tier}]) {
		return ""
	}
	return tier
}
