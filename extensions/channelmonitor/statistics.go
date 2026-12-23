package channelmonitor

import (
	"math"
	"slices"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const sampleLimit = 10000
const bucketCount = 48

// Optional count blocks distinguish a hidden count from an observed zero.
type OutcomeCounts struct {
	Outcomes  int `json:"outcomes"`
	Successes int `json:"successes"`
}

type RequestCounts struct {
	OutcomeCounts
	TTFTSamples    int `json:"ttft_samples"`
	SpeedSamples   int `json:"speed_samples"`
	CacheSamples   int `json:"cache_samples"`
	LatencySamples int `json:"latency_samples"`
}

type Metrics struct {
	*RequestCounts
	SuccessRate        *float64 `json:"success_rate"`
	TTFTSeconds        *float64 `json:"ttft_seconds"`
	TokensPerSecond    *float64 `json:"tokens_per_second"`
	CacheHitRate       *float64 `json:"cache_hit_rate"`
	LatencySeconds     *float64 `json:"latency_seconds"`
	FastestTTFT        *float64 `json:"fastest_ttft_seconds"`
	MaxTokensPerSecond *float64 `json:"max_tokens_per_second"`
	latencySeconds     float64
	recent             OutcomeCounts
	frtMS              float64
	generationMS       float64
	outputTokens       float64
	inputTokens        float64
	cacheTokens        float64
}

func newMetrics() Metrics {
	return Metrics{RequestCounts: &RequestCounts{}}
}

type Bucket struct {
	*OutcomeCounts
	Start          int64    `json:"start"`
	End            int64    `json:"end"`
	SuccessRate    *float64 `json:"success_rate"`
	Status         string   `json:"status"`
	Source         string   `json:"source,omitempty"`
	Probes         int      `json:"probes"`
	ProbeSuccesses int      `json:"probe_successes"`
	hasLocalError  bool
}

type ModelStats struct {
	Model   string    `json:"model"`
	Enabled bool      `json:"enabled"`
	Probe   *ProbeRun `json:"probe,omitempty"`
	Metrics
}

type GroupStats struct {
	Metrics
	ProbeSummary  *ProbeSummary `json:"probe_summary,omitempty"`
	Timeline      []Bucket      `json:"timeline"`
	Models        []ModelStats  `json:"models"`
	SampleLimited bool          `json:"sample_limited"`
	ObservedFrom  int64         `json:"observed_from"`
}

// Only these fields are decoded. Neither raw metadata nor routing diagnostics
// are ever included in the user-facing response.
type logMetadata struct {
	FRT              *float64 `json:"frt"`
	CacheTokens      *float64 `json:"cache_tokens"`
	CacheWriteTokens float64  `json:"cache_write_tokens"`
	CacheCreation    float64  `json:"cache_creation_tokens"`
	InputTokensTotal float64  `json:"input_tokens_total"`
	UsageSemantic    string   `json:"usage_semantic"`
	StreamStatus     *struct {
		Status string `json:"status"`
	} `json:"stream_status"`
	AdminInfo struct {
		RequestPolicy []struct {
			ChannelID   int    `json:"channel_id"`
			ErrorSource string `json:"error_source"`
		} `json:"request_policy"`
	} `json:"admin_info"`
}

func (m *Metrics) observePerformance(log model.Log, metadata logMetadata) {
	if log.UseTime > 0 {
		m.latencySeconds += float64(log.UseTime)
		m.LatencySamples++
	}
	// UseTime is stored in whole seconds. Throughput is therefore an estimate;
	// only stream records with a usable generation interval contribute to it.
	if log.IsStream && metadata.FRT != nil && *metadata.FRT >= 0 && *metadata.FRT <= float64(log.UseTime+1)*1000 {
		m.frtMS += *metadata.FRT
		m.TTFTSamples++
		seconds := *metadata.FRT / 1000
		if m.FastestTTFT == nil || seconds < *m.FastestTTFT {
			m.FastestTTFT = &seconds
		}
		generationMS := float64(log.UseTime)*1000 - *metadata.FRT
		if generationMS > 0 && log.CompletionTokens > 0 {
			m.generationMS += generationMS
			m.outputTokens += float64(log.CompletionTokens)
			m.SpeedSamples++
			speed := float64(log.CompletionTokens) / generationMS * 1000
			if m.MaxTokensPerSecond == nil || speed > *m.MaxTokensPerSecond {
				m.MaxTokensPerSecond = &speed
			}
		}
	}
	if metadata.CacheTokens == nil || *metadata.CacheTokens < 0 || *metadata.CacheTokens > math.MaxInt64 || log.PromptTokens < 0 ||
		metadata.InputTokensTotal < 0 || metadata.InputTokensTotal > math.MaxInt64 || metadata.CacheWriteTokens < 0 || metadata.CacheWriteTokens > math.MaxInt64 || metadata.CacheCreation < 0 || metadata.CacheCreation > math.MaxInt64 {
		return
	}
	input := float64(log.PromptTokens)
	if metadata.InputTokensTotal > 0 {
		input = metadata.InputTokensTotal
	} else if metadata.UsageSemantic == "anthropic" {
		// Anthropic input_tokens excludes cache reads and writes. Prefer the
		// already normalized input total when the gateway supplies one.
		input += *metadata.CacheTokens + max(metadata.CacheWriteTokens, metadata.CacheCreation)
	}
	if input > 0 && *metadata.CacheTokens <= input {
		m.inputTokens += input
		m.cacheTokens += *metadata.CacheTokens
		m.CacheSamples++
	}
}

func (m *Metrics) finish(completeLogs bool) {
	if m.LatencySamples > 0 {
		seconds := m.latencySeconds / float64(m.LatencySamples)
		m.LatencySeconds = &seconds
	}
	if completeLogs && m.Outcomes > 0 {
		rate := float64(m.Successes) / float64(m.Outcomes) * 100
		m.SuccessRate = &rate
	}
	if m.TTFTSamples > 0 {
		seconds := m.frtMS / float64(m.TTFTSamples) / 1000
		m.TTFTSeconds = &seconds
	}
	if m.generationMS > 0 {
		speed := m.outputTokens / m.generationMS * 1000
		m.TokensPerSecond = &speed
	}
	if m.inputTokens > 0 {
		rate := m.cacheTokens / m.inputTokens * 100
		m.CacheHitRate = &rate
	}
}

func healthStatus(outcomes int, rate *float64) string {
	if outcomes == 0 {
		return "idle"
	}
	if rate == nil {
		return "unknown"
	}
	if *rate >= 80 {
		return "healthy"
	}
	if *rate >= 60 {
		return "degraded"
	}
	return "unhealthy"
}

func collectStats(db *gorm.DB, group string, window time.Duration, now int64, completeLogs bool) (GroupStats, error) {
	start := now - int64(window.Seconds())
	step := int64(window.Seconds()) / bucketCount
	timelineStart := start - start%step
	// Keep clock-aligned periods while retaining the full rolling window,
	// including the partially observed periods at both edges and live requests.
	timelineSize := int((now-timelineStart)/step) + 1
	stats := GroupStats{Metrics: newMetrics(), Timeline: make([]Bucket, timelineSize), Models: []ModelStats{}, ObservedFrom: start}
	for i := range stats.Timeline {
		stats.Timeline[i] = Bucket{OutcomeCounts: &OutcomeCounts{}, Start: timelineStart + int64(i)*step, End: timelineStart + int64(i+1)*step, Status: "unknown"}
	}
	query := db.Model(&model.Log{}).
		Where(clause.Eq{Column: "group", Value: group}).
		Where("created_at >= ? AND created_at <= ? AND type IN ? AND channel_id > ?", start, now, []int{model.LogTypeConsume, model.LogTypeError}, 0).
		Session(&gorm.Session{})
	var logs []model.Log
	err := query.Select("created_at", "type", "model_name", "prompt_tokens", "completion_tokens", "use_time", "is_stream", "channel_id", "other").
		Order("created_at DESC").Order("request_id DESC").Limit(sampleLimit + 1).Find(&logs).Error
	if err != nil {
		return stats, err
	}
	var historyEnd int64
	stats.SampleLimited = len(logs) > sampleLimit
	if stats.SampleLimited {
		// Count the entire first unsampled second in the history query. Request
		// IDs can repeat, so splitting that second by ID can lose or double count rows.
		historyEnd = logs[sampleLimit].CreatedAt
		logs = logs[:sampleLimit]
	}
	models := make(map[string]*ModelStats)
	observe := func(log model.Log, sampled bool) {
		metadata := logMetadata{}
		if log.Other != "" && common.UnmarshalJsonStr(log.Other, &metadata) != nil {
			metadata = logMetadata{}
		}
		bucket := &stats.Timeline[(log.CreatedAt-timelineStart)/step]
		if log.Type == model.LogTypeError {
			for i := len(metadata.AdminInfo.RequestPolicy) - 1; i >= 0; i-- {
				event := metadata.AdminInfo.RequestPolicy[i]
				if event.ChannelID == log.ChannelId && event.ErrorSource != "" {
					if event.ErrorSource == "local" {
						bucket.hasLocalError = true
						return
					}
					break
				}
			}
		}
		entry := models[log.ModelName]
		if entry == nil {
			entry = &ModelStats{Model: log.ModelName, Metrics: newMetrics()}
			models[log.ModelName] = entry
		}
		success := log.Type == model.LogTypeConsume && (metadata.StreamStatus == nil || metadata.StreamStatus.Status == "ok")
		if sampled && success {
			stats.observePerformance(log, metadata)
			entry.observePerformance(log, metadata)
		}
		if sampled && stats.SampleLimited && log.CreatedAt == historyEnd {
			return
		}
		countsForLog := []*OutcomeCounts{&stats.OutcomeCounts, &entry.OutcomeCounts, bucket.OutcomeCounts}
		if log.CreatedAt >= now-900 {
			countsForLog = append(countsForLog, &stats.recent, &entry.recent)
		}
		for _, counts := range countsForLog {
			counts.Outcomes++
			if success {
				counts.Successes++
			}
		}
	}
	for _, log := range logs {
		observe(log, true)
	}
	if stats.SampleLimited {
		// Stream older outcomes without sorting or retaining the entire log window.
		// Both paths use the same stream failure and local error classification.
		rows, err := query.Where("created_at <= ?", historyEnd).
			Select("created_at, type, COALESCE(model_name, ''), channel_id, COALESCE(other, '')").Rows()
		if err != nil {
			return stats, err
		}
		defer rows.Close()
		var log model.Log
		for rows.Next() {
			if err := rows.Scan(&log.CreatedAt, &log.Type, &log.ModelName, &log.ChannelId, &log.Other); err != nil {
				return stats, err
			}
			observe(log, false)
		}
		if err := rows.Err(); err != nil {
			return stats, err
		}
	}
	stats.Metrics.finish(completeLogs)
	for _, entry := range models {
		entry.Metrics.finish(completeLogs)
		stats.Models = append(stats.Models, *entry)
	}
	slices.SortFunc(stats.Models, func(a, b ModelStats) int { return strings.Compare(a.Model, b.Model) })
	for i := range stats.Timeline {
		bucket := &stats.Timeline[i]
		if completeLogs && bucket.Outcomes > 0 {
			rate := float64(bucket.Successes) / float64(bucket.Outcomes) * 100
			bucket.SuccessRate = &rate
			bucket.Status = healthStatus(bucket.Outcomes, bucket.SuccessRate)
		}
	}
	return stats, nil
}
