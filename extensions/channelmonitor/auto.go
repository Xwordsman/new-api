package channelmonitor

import (
	"context"
	"slices"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"gorm.io/gorm"
)

func (m Metrics) routingMetrics() service.AutoMetrics {
	result := service.AutoMetrics{Success: m.SuccessRate, Speed: m.TokensPerSecond, TTFT: m.TTFTSeconds}
	if m.SuccessRate != nil {
		// A symmetric prior tempers tiny samples. Give the last 15 minutes
		// extra weight without treating idle periods or probes as successes.
		result.Stability = float64(m.Successes+1) / float64(m.Outcomes+2)
		if m.recent.Outcomes > 0 {
			weight := min(0.4, float64(m.recent.Outcomes)/10)
			result.Stability = (1-weight)*result.Stability + weight*float64(m.recent.Successes)/float64(m.recent.Outcomes)
		}
	}
	return result
}

func autoSnapshot(db *gorm.DB, config setting.SmartAutoSettings, now time.Time) (*service.AutoSnapshot, error) {
	snapshot := &service.AutoSnapshot{Updated: now, WindowHours: config.WindowHours, Groups: make(map[string]map[string]service.AutoMetrics)}
	complete := common.LogConsumeEnabled && constant.ErrorLogEnabled
	for _, group := range config.Groups {
		stats, err := collectStats(db, group, time.Duration(config.WindowHours)*time.Hour, now.Unix(), complete)
		if err != nil {
			return nil, err
		}
		metrics := map[string]service.AutoMetrics{"": stats.routingMetrics()}
		for _, entry := range stats.Models {
			metrics[entry.Model] = entry.routingMetrics()
		}
		snapshot.Groups[group] = metrics
	}
	return snapshot, nil
}

// Every gateway keeps its own read-only view, independent of the public
// monitor and the primary node's probe schedule. Refreshes never overlap.
func RefreshAutoMetrics() {
	var previous setting.SmartAutoSettings
	var next time.Time
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for now := time.Now(); ; now = <-ticker.C {
		config := setting.SmartAuto()
		if !config.Enabled {
			service.AutoMeasurements.Store(nil)
			previous = config
			continue
		}
		if previous.Enabled && now.Before(next) && config.WindowHours == previous.WindowHours && config.RefreshMinutes == previous.RefreshMinutes && slices.Equal(config.Groups, previous.Groups) {
			continue
		}
		previous = config
		interval := time.Duration(config.RefreshMinutes) * time.Minute
		ctx, cancel := context.WithTimeout(context.Background(), interval)
		snapshot, err := autoSnapshot(model.LOG_DB.WithContext(ctx), config, now)
		cancel()
		if err != nil {
			common.SysError(common.LogText("Auto routing metrics refresh failed: %v", err))
		} else {
			service.AutoMeasurements.Store(snapshot)
		}
		next = now.Add(interval)
	}
}
