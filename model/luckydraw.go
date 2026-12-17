package model

import (
	"context"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/luckydraw/policy"
	"github.com/QuantumNous/new-api/logger"
)

// UserLuckyDraw updates the cache and logs the wallet credit only for a newly committed draw.
func UserLuckyDraw(ctx context.Context, userID int, key string, version int, verified bool) (*policy.Result, error) {
	result, err := policy.Draw(DB.WithContext(ctx), userID, key, version, time.Now(), verified)
	if err != nil || result.Replay || result.Record.QuotaAwarded <= 0 {
		return result, err
	}
	award := result.Record.QuotaAwarded
	syncCreditUserQuotaCache(userID, award, "lucky draw")
	RecordLog(userID, LogTypeSystem, common.NewMessage("Lucky draw #{{draw_id}}, {{quota}} credited to wallet", map[string]any{
		"draw_id": result.Record.ID,
		"quota":   logger.FormatQuota(award),
	}))
	return result, nil
}
