package benchmark

import (
	"cmp"
	"net/http"
	"slices"
	"time"

	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type protocolStats struct {
	ChannelID    int    `json:"channel_id"`
	Model        string `json:"model"`
	PromptName   string `json:"prompt_name"`
	PromptID     int64  `json:"prompt_id"`
	Protocol     string `json:"protocol"`
	Attempts     int    `json:"attempts"`
	Passed       int    `json:"passed"`
	CacheSamples int    `json:"cache_samples"`
	InputTokens  int64  `json:"input_tokens"`
	CachedTokens int64  `json:"cached_tokens"`
	Billed       int    `json:"billed"`
	Quota        int64  `json:"quota"`
	Timed        int    `json:"timed"`
	TTFTMS       int64  `json:"ttft_ms"`
}

func compareProtocols(c *gin.Context) {
	db := model.DB.WithContext(c.Request.Context())
	s, ok := viewerSettings(c, db)
	if !ok {
		return
	}
	kind := c.Query("kind")
	if kind != "svg" && kind != "candy" {
		respond(c, nil, errInvalid)
		return
	}
	for _, g := range visibleGroups(s, c.GetString("user_group")) {
		if g.Group == c.Query("group") {
			stats, err := protocolComparison(db, g.Group, kind, time.Now().Unix())
			respond(c, stats, err)
			return
		}
	}
	c.Status(http.StatusNotFound)
}

// Read one group's scheduled samples only, without fetching generated artwork.
// Compare exact prompt text in Go: SQL collations can merge different prompts.
func protocolComparison(db *gorm.DB, group, kind string, now int64) ([]protocolStats, error) {
	rows, err := localRuns(db).Model(&Run{}).
		Select("id, model, prompt_name, prompt, channel_id, protocol, status, input_tokens, cached_tokens, quota, ttft_ms").
		Where("group_name = ? AND kind = ? AND created_at BETWEEN ? AND ?", group, kind, now-7*86400, now).
		Where("manual = ? AND status <> ? AND channel_id > 0 AND protocol IN ?", false, "running", []string{ProtocolChat, ProtocolResponses}).
		Order("created_at, id").Rows()
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type key struct {
		channel         int
		model, protocol string
		promptID        int64
	}
	prompts := make(map[string]int64)
	byKey := make(map[key]*protocolStats)
	for rows.Next() {
		var run Run
		if err := db.ScanRows(rows, &run); err != nil {
			return nil, err
		}
		if prompts[run.Prompt] == 0 {
			prompts[run.Prompt] = run.ID
		}
		k := key{run.ChannelID, run.Model, run.Protocol, prompts[run.Prompt]}
		stats := byKey[k]
		if stats == nil {
			stats = &protocolStats{ChannelID: run.ChannelID, Model: run.Model, Protocol: run.Protocol, PromptID: k.promptID, PromptName: run.PromptName}
			byKey[k] = stats
		}
		stats.Attempts++
		if run.Status == "passed" {
			stats.Passed++
		}
		if run.CachedTokens != nil && run.InputTokens > 0 && *run.CachedTokens >= 0 && *run.CachedTokens <= run.InputTokens {
			stats.CacheSamples++
			stats.InputTokens += int64(run.InputTokens)
			stats.CachedTokens += int64(*run.CachedTokens)
		}
		if run.Quota != nil {
			stats.Billed++
			stats.Quota += int64(*run.Quota)
		}
		if run.TTFTMS != nil {
			stats.Timed++
			stats.TTFTMS += *run.TTFTMS
		}
	}
	result := make([]protocolStats, 0, len(byKey))
	for _, stats := range byKey {
		result = append(result, *stats)
	}
	slices.SortFunc(result, func(a, b protocolStats) int {
		return cmp.Or(cmp.Compare(a.ChannelID, b.ChannelID), cmp.Compare(a.Model, b.Model), cmp.Compare(a.PromptID, b.PromptID), cmp.Compare(a.Protocol, b.Protocol))
	})
	return result, rows.Err()
}
