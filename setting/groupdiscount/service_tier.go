package groupdiscount

import (
	"errors"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relaykit/relayconvert/reasoning"
)

// Groups without a rule forward client-selected GPT acceleration at model rates.
type ServiceTierRule struct {
	Group           string   `json:"group"`
	Mode            string   `json:"mode"`
	ForceFast       bool     `json:"force_fast,omitempty"`
	ForceUltraFast  bool     `json:"force_ultrafast,omitempty"`
	FreeFast        bool     `json:"free_fast"`
	FreeUltraFast   bool     `json:"free_ultrafast"`
	UltraFastModels []string `json:"ultrafast_models"`
	StandardModels  []string `json:"standard_models"`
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
		index.rules[rule.Group] = rule
	}
	return index, nil
}

type ServiceTier struct {
	Managed                 bool
	Forwarded               string
	freeFast, freeUltraFast bool
}

// Use the billing model family across channels. Pricing can contain a UF
// multiplier before a model supports it. Unknown models follow the client.
func maxGPTServiceTier(model string) string {
	if strings.Contains(model, "@") {
		model = reasoning.ParseModelModifiers(model).Base
	}
	_, model = reasoning.ParseOpenAIReasoningEffortFromModelSuffix(model, nil)
	if i := len(model) - len(time.DateOnly) - 1; i > 0 && model[i] == '-' {
		if _, err := time.Parse(time.DateOnly, model[i+1:]); err == nil {
			model = model[:i]
		}
	}
	switch model {
	case "gpt-6.3-astra":
		return "priority"
	case "gpt-5.6-luna", "gpt-5.6-sol", "gpt-6-astra", "gpt-6-luna", "gpt-6-sol",
		"gpt-6.1-sol", "gpt-6.1-terra", "gpt-6.2-astra", "gpt-6.2-sol":
		return "ultrafast"
	}
	return ""
}

func (tiers ServiceTiers) Resolve(group, model, requested string) ServiceTier {
	if !strings.HasPrefix(model, "gpt-") {
		return ServiceTier{}
	}
	rule, configured := tiers.rules[group]
	if !configured {
		if requested != "fast" && requested != "priority" && requested != "ultrafast" {
			return ServiceTier{}
		}
		rule.Mode = "client"
	}
	tier := requested
	limit := maxGPTServiceTier(model)
	switch rule.Mode {
	case "auto":
		if rule.ForceUltraFast && limit == "ultrafast" {
			tier = "ultrafast"
		} else if rule.ForceFast && limit != "" {
			tier = "priority"
		}
	case "fast", "ultrafast":
		tier = rule.Mode
	}
	// Old rules with explicit lists keep their original fallback and fees.
	if rule.Mode == "ultrafast" || len(rule.UltraFastModels) > 0 {
		if tier == "ultrafast" && !slices.Contains(rule.UltraFastModels, model) {
			tier = "priority"
		}
	} else if tier == "ultrafast" && (limit == "priority" || strings.HasPrefix(model, "gpt-6.3-astra-")) {
		tier = "priority"
	}
	if slices.Contains(rule.StandardModels, model) {
		tier = ""
	} else if tier == "fast" {
		tier = "priority"
	}
	return ServiceTier{Managed: true, Forwarded: tier, freeFast: rule.FreeFast, freeUltraFast: rule.FreeUltraFast}
}

func (tier ServiceTier) Billable(value string) string {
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
