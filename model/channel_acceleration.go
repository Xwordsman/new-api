package model

import (
	"cmp"
	"encoding/json"
	"errors"
	"math"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/groupdiscount"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type TierPriceConflict struct {
	Group    string          `json:"group"`
	Current  dto.GPTTierFees `json:"current"`
	Proposed dto.GPTTierFees `json:"proposed"`
}

type TierPriceConflicts []TierPriceConflict

func (TierPriceConflicts) Error() string { return "GPT acceleration prices differ from group prices" }

func (channel *Channel) supportsGPTAcceleration() bool {
	switch channel.Type {
	case constant.ChannelTypeOpenAI, constant.ChannelTypeCodex, constant.ChannelTypeAdvancedCustom, constant.ChannelTypeSub2API, constant.ChannelTypeNewAPI, constant.ChannelTypeVLLM, constant.ChannelTypeSGLang, constant.ChannelTypeTaskPlugin:
		for model := range strings.SplitSeq(channel.Models, ",") {
			if groupdiscount.GPTServiceTierModel(strings.TrimSpace(model)) != "" {
				return true
			}
		}
	}
	return false
}

// Use the existing promotions revision so a concurrent group edit cannot
// silently replace a price agreed during a channel edit (or vice versa).
func (channel *Channel) syncTierPrices(tx *gorm.DB, canReplace bool) (string, error) {
	if channel.OtherSettings == "" {
		return "", nil
	}
	var settings dto.ChannelOtherSettings
	if err := common.UnmarshalJsonStr(channel.OtherSettings, &settings); err != nil {
		return "", err
	}
	policy := settings.GPTAcceleration
	if policy == nil {
		return "", nil
	}
	if !channel.supportsGPTAcceleration() || !slices.Contains([]string{"standard", "client", "fast", "ultrafast"}, policy.Mode) {
		return "", common.NewMessage("Invalid parameters")
	}
	if policy.Mode == "standard" {
		if len(policy.Resolutions) > 0 || policy.ChargeFast || policy.ChargeUltraFast {
			return "", channel.setAcceleration(&dto.GPTAcceleration{Mode: "standard"})
		}
		return "", nil
	}
	var option Option
	key := clause.Eq{Column: "key", Value: groupdiscount.OptionKey}
	err := lockForUpdate(tx).Where(key).Take(&option).Error
	missing := errors.Is(err, gorm.ErrRecordNotFound)
	if err != nil && !missing {
		return "", err
	}
	var saved struct {
		Revision int64                           `json:"revision"`
		Rules    []groupdiscount.ServiceTierRule `json:"service_tiers"`
	}
	doc := map[string]json.RawMessage{}
	if !missing {
		if err := common.UnmarshalJsonStr(option.Value, &saved); err != nil {
			return "", err
		}
		if err := common.UnmarshalJsonStr(option.Value, &doc); err != nil {
			return "", err
		}
	}
	if doc == nil || saved.Revision < 0 || saved.Revision == math.MaxInt64 {
		return "", common.NewMessage("Invalid parameters")
	}
	indices := make(map[string]int, len(saved.Rules))
	for i, rule := range saved.Rules {
		indices[rule.Group] = i
	}
	var conflicts TierPriceConflicts
	retained := map[string]dto.GPTTierResolution{}
	changed := false
	for _, group := range channel.GetGroups() {
		i, found := indices[group]
		if !found {
			// An existing group with legacy GPT routes already charges model rates.
			var models []string
			if err := tx.Model(&Ability{}).Distinct("model").Where(commonGroupCol+" = ? AND model LIKE ?", group, "gpt-%").Pluck("model", &models).Error; err != nil {
				return "", err
			}
			fees := policy.GPTTierFees
			for _, name := range models {
				if groupdiscount.GPTServiceTierModel(name) != "" {
					fees = dto.GPTTierFees{ChargeFast: true, ChargeUltraFast: true}
					break
				}
			}
			i = len(saved.Rules)
			indices[group] = i
			saved.Rules = append(saved.Rules, groupdiscount.ServiceTierRule{Group: group, Mode: "client", FreeFast: !fees.ChargeFast, FreeUltraFast: !fees.ChargeUltraFast})
			changed = true
		}
		rule := &saved.Rules[i]
		current := rule.Fees()
		resolution := policy.Resolutions[group]
		if resolution.Action == "backup" && resolution.Current == current {
			retained[group] = resolution
			continue
		}
		if current == policy.GPTTierFees {
			continue
		}
		switch {
		case resolution.Current == current && resolution.Action == "cover":
			retained[group] = resolution
		case resolution.Current == current && resolution.Action == "replace" && canReplace:
			rule.FreeFast, rule.FreeUltraFast = !policy.ChargeFast, !policy.ChargeUltraFast
			changed = true
		default:
			conflicts = append(conflicts, TierPriceConflict{group, current, policy.GPTTierFees})
		}
	}
	if len(conflicts) > 0 {
		return "", conflicts
	}
	if len(policy.Resolutions) > 0 {
		policy.Resolutions = retained
		if err := channel.setAcceleration(policy); err != nil {
			return "", err
		}
	}
	if !changed {
		return "", nil
	}
	doc["revision"], err = common.Marshal(saved.Revision + 1)
	if err != nil {
		return "", err
	}
	doc["service_tiers"], err = common.Marshal(saved.Rules)
	if err != nil {
		return "", err
	}
	raw, err := common.Marshal(doc)
	if err != nil {
		return "", err
	}
	var candidate groupdiscount.Runtime
	if err = candidate.Load(string(raw)); err != nil {
		return "", err
	}
	if missing {
		err = tx.Create(&Option{Key: groupdiscount.OptionKey, Value: string(raw)}).Error
	} else {
		result := tx.Model(&Option{}).Where(key).Where("value = ?", option.Value).Update("value", string(raw))
		if result.Error != nil {
			return "", result.Error
		}
		if result.RowsAffected != 1 {
			return "", common.NewMessage("GPT acceleration prices differ from group prices")
		}
	}
	return string(raw), err
}

// Preserve unrelated settings, including fields supplied by plugins.
func (channel *Channel) setAcceleration(policy *dto.GPTAcceleration) error {
	var fields map[string]json.RawMessage
	if err := common.UnmarshalJsonStr(channel.OtherSettings, &fields); err != nil {
		return err
	}
	raw, err := common.Marshal(policy)
	if err != nil {
		return err
	}
	fields["gpt_acceleration"] = raw
	raw, err = common.Marshal(fields)
	if err != nil {
		return err
	}
	channel.OtherSettings = string(raw)
	return nil
}

func publishChannelPrices(raw string) error {
	defer BumpSyncTopic(SyncTopicChannels)
	if raw == "" {
		return nil
	}
	defer BumpSyncTopic(SyncTopicOptions)
	return PublishCommittedOptions(map[string]string{groupdiscount.OptionKey: raw})
}

// Prefer complimentary upgrades, then normal priorities. Explicit standby
// channels always come last, even in a group charging for both tiers.
type routePriority struct {
	acceleration int
	priority     int64
}

func tierRouteRanks(group, model string, ids []int, channels map[int]*Channel) map[int]int {
	tiers := groupdiscount.Default.TierRules()
	rule, ok := tiers.Rule(group)
	if !ok || groupdiscount.GPTServiceTierModel(model) == "" {
		return nil
	}
	ranks := make(map[int]int, len(ids))
	for _, id := range ids {
		c := channels[id]
		if c == nil {
			continue
		}
		var settings struct {
			GPTAcceleration *dto.GPTAcceleration `json:"gpt_acceleration"`
		}
		if c.OtherSettings != "" && common.UnmarshalJsonStr(c.OtherSettings, &settings) != nil {
			continue
		}
		if settings.GPTAcceleration != nil && settings.GPTAcceleration.Resolutions[group].Action == "backup" {
			ranks[id] = -1
			continue
		}
		if !rule.FreeFast && !rule.FreeUltraFast {
			continue
		}
		tier := tiers.ForChannel(group, model, "", settings.GPTAcceleration, id)
		switch {
		case rule.FreeUltraFast && tier.Forwarded == "ultrafast":
			ranks[id] = 2
		case rule.FreeFast && tier.Forwarded == "priority":
			ranks[id] = 1
		}
	}
	return ranks
}

func retryPriority(priorities map[routePriority]bool, retry int) routePriority {
	sorted := make([]routePriority, 0, len(priorities))
	for p := range priorities {
		sorted = append(sorted, p)
	}
	slices.SortFunc(sorted, func(a, b routePriority) int {
		if a.acceleration != b.acceleration {
			return cmp.Compare(b.acceleration, a.acceleration)
		}
		return cmp.Compare(b.priority, a.priority)
	})
	return sorted[min(retry, len(sorted)-1)]
}
