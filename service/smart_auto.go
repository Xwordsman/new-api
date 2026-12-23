package service

import (
	"cmp"
	"math"
	"slices"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/groupdiscount"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
)

// Only aggregate measurements enter the routing snapshot. Nil means unobserved.
type AutoMetrics struct {
	Success   *float64 `json:"success"`
	Speed     *float64 `json:"speed"`
	TTFT      *float64 `json:"ttft"`
	Stability float64  `json:"stability"`
}

type AutoSnapshot struct {
	Updated     time.Time
	WindowHours int
	Groups      map[string]map[string]AutoMetrics
}

var AutoMeasurements atomic.Pointer[AutoSnapshot]

func CurrentAutoMetrics() map[string]map[string]AutoMetrics {
	snapshot := AutoMeasurements.Load()
	config := setting.SmartAuto()
	if snapshot == nil || snapshot.WindowHours != config.WindowHours || time.Since(snapshot.Updated) > time.Duration(2*config.RefreshMinutes+1)*time.Minute {
		return nil
	}
	return snapshot.Groups
}

func TokenAutoRoute(c *gin.Context) *model.AutoRoute {
	if c == nil {
		return nil
	}
	route, _ := common.GetContextKeyType[*model.AutoRoute](c, constant.ContextKeyTokenAutoRoute)
	return route
}

// Smart Auto has its own grant. A specific denial of Auto still takes precedence.
func SmartAutoGroups(userGroup string) []string {
	config := setting.SmartAuto()
	if !config.Enabled {
		return nil
	}
	special, _ := ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.Get(userGroup)
	if _, blocked := special["-:auto"]; blocked {
		return nil
	}
	usable := GetUserUsableGroups(userGroup)
	groups := make([]string, 0, len(config.Groups))
	for _, group := range config.Groups {
		if _, ok := usable[group]; ok && ratio_setting.ContainsGroupRatio(group) {
			groups = append(groups, group)
		}
	}
	return groups
}

// SmartAutoRouteHasCandidate checks that a saved route still has an eligible
// group after current access grants and per-user group prices are applied.
func SmartAutoRouteHasCandidate(userID int, userGroup string, groups []string, route *model.AutoRoute) bool {
	if route == nil {
		return false
	}
	allowed := SmartAutoGroups(userGroup)
	prices := groupdiscount.Default.CaptureForUser(userID, time.Now())
	for _, group := range groups {
		if !slices.Contains(allowed, group) || group == route.Fallback && !setting.SmartAuto().AllowFallback {
			continue
		}
		ratio := prices.Resolve(userGroup, group).GroupRatio
		if ratio >= 0 && !math.IsNaN(ratio) && !math.IsInf(ratio, 0) && (route.MaxRatio == nil || ratio <= *route.MaxRatio) {
			return true
		}
	}
	return false
}

func smartCandidates(c *gin.Context, userGroup, modelName string, route *model.AutoRoute) []string {
	allowed := SmartAutoGroups(userGroup)
	prices := groupdiscount.Default.CaptureForUser(c.GetInt("id"), time.Now())
	ratios := map[string]float64{}
	groups := []string{}
	for _, group := range c.GetStringSlice(string(constant.ContextKeyTokenAutoGroups)) {
		if !slices.Contains(allowed, group) || slices.Contains(groups, group) || group == route.Fallback && !setting.SmartAuto().AllowFallback {
			continue
		}
		ratio := prices.Resolve(userGroup, group).GroupRatio
		if ratio < 0 || math.IsNaN(ratio) || math.IsInf(ratio, 0) || route.MaxRatio != nil && ratio > *route.MaxRatio {
			continue
		}
		ratios[group] = ratio
		groups = append(groups, group)
		if len(groups) == setting.GetMaxTokenAutoGroups() {
			break
		}
	}
	metrics := CurrentAutoMetrics()
	slices.SortStableFunc(groups, func(a, b string) int {
		if a == b {
			return 0
		}
		if a == route.Fallback {
			return 1
		}
		if b == route.Fallback {
			return -1
		}
		if route.Strategy == "custom" {
			return 0
		}
		left, right := metrics[a][modelName], metrics[b][modelName]
		cost := cmp.Compare(ratios[a], ratios[b])
		stable := cmp.Compare(right.Stability, left.Stability)
		switch route.Strategy {
		case "cost":
			return cmp.Or(cost, stable)
		case "speed":
			if speed := cmp.Compare(metricValue(right.Speed, -1), metricValue(left.Speed, -1)); speed != 0 {
				return speed
			}
			if latency := cmp.Compare(metricValue(left.TTFT, math.MaxFloat64), metricValue(right.TTFT, math.MaxFloat64)); latency != 0 {
				return latency
			}
		}
		return cmp.Or(stable, cost)
	})
	return groups
}

func metricValue(value *float64, missing float64) float64 {
	if value == nil {
		return missing
	}
	return *value
}

// The distributor and relay use separate RetryParams. Attempted groups live
// on the request, so a cache hit or a skipped group cannot reset the budget.
func RelayRetryLimit(c *gin.Context) int {
	if TokenAutoRoute(c) == nil || !common.GetContextKeyBool(c, constant.ContextKeyTokenCrossGroupRetry) {
		return common.RetryTimes
	}
	return max(0, min(setting.SmartAuto().Attempts, len(c.GetStringSlice(string(constant.ContextKeyTokenAutoGroups))))-1)
}

func smartChannel(param *RetryParam, route *model.AutoRoute) (*model.Channel, string, error) {
	c := param.Ctx
	groups := smartCandidates(c, common.GetContextKeyString(c, constant.ContextKeyUserGroup), param.ModelName, route)
	cross := common.GetContextKeyBool(c, constant.ContextKeyTokenCrossGroupRetry)
	tried := c.GetStringSlice("smart_auto_tried")
	current := common.GetContextKeyString(c, constant.ContextKeyAutoGroup)
	var lookupErr error
	for _, group := range groups {
		priority := 0
		if param.GetRetry() > 0 && !cross {
			if group != current {
				continue
			}
			priority = max(0, param.GetRetry()-c.GetInt(ginKeyChannelAffinityRetryOffset))
		} else if slices.Contains(tried, group) {
			continue
		}
		channel, err := model.GetRandomSatisfiedChannel(group, param.ModelName, priority, GetChannelConstraints(c).Filters)
		if err != nil {
			lookupErr = err
			continue
		}
		if channel == nil {
			continue
		}
		common.SetContextKey(c, constant.ContextKeyAutoGroup, group)
		return channel, group, nil
	}
	return nil, "auto", lookupErr
}

// Mark the group only after admission. A busy channel can still be replaced
// inside the same group before an upstream attempt has started.
func RecordAutoAttempt(c *gin.Context) {
	route := TokenAutoRoute(c)
	if route == nil {
		return
	}
	group := common.GetContextKeyString(c, constant.ContextKeyAutoGroup)
	tried := c.GetStringSlice("smart_auto_tried")
	if group == "" || slices.Contains(tried, group) {
		return
	}
	c.Set("smart_auto_tried", append(tried, group))
	if setting.SmartAuto().LogRoutes {
		reason := route.Strategy
		if group == route.Fallback {
			reason = "fallback"
		}
		RequestPolicy(c).AddEvent(PolicyEvent{Group: group, Decision: PolicyDecision{Action: "select", Reason: reason, Source: "smart_auto"}})
	}
}
