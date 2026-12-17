package groupdiscount

import (
	"errors"
	"slices"
	"strings"
	"unicode/utf8"
)

// Groups without a rule forward client-selected GPT acceleration at model rates.
type ServiceTierRule struct {
	Group           string   `json:"group"`
	Mode            string   `json:"mode"`
	FreeFast        bool     `json:"free_fast"`
	FreeUltraFast   bool     `json:"free_ultrafast"`
	UltraFastModels []string `json:"ultrafast_models"`
	StandardModels  []string `json:"standard_models"`
}

type ServiceTiers struct {
	rules map[string]ServiceTierRule
}

func IndexServiceTiers(rules []ServiceTierRule) (ServiceTiers, error) {
	index := ServiceTiers{rules: make(map[string]ServiceTierRule, len(rules))}
	for _, rule := range rules {
		if rule.Group == "" || rule.Group == "auto" || strings.TrimSpace(rule.Group) != rule.Group ||
			utf8.RuneCountInString(rule.Group) > 128 || !slices.Contains([]string{"client", "fast", "ultrafast"}, rule.Mode) {
			return ServiceTiers{}, errors.New("invalid group service tier")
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

// Forced UltraFast is opt-in per model. Client-selected UltraFast uses the
// same list when configured, otherwise only known Fast-only models fall back.
func (rule ServiceTierRule) allowsUltraFast(model string) bool {
	if rule.Mode == "ultrafast" || len(rule.UltraFastModels) > 0 {
		return slices.Contains(rule.UltraFastModels, model)
	}
	return model != "gpt-6.3-astra" && !strings.HasPrefix(model, "gpt-6.3-astra-")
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
	if rule.Mode != "client" {
		tier = rule.Mode
	}
	switch {
	case slices.Contains(rule.StandardModels, model):
		tier = ""
	case tier == "ultrafast" && !rule.allowsUltraFast(model):
		tier = "priority"
	case tier == "fast":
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
