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
	return UserLuckyDrawBatch(ctx, userID, policy.DrawRequest{Key: key, Version: version, Count: 1}, verified)
}

func UserLuckyDrawBatch(ctx context.Context, userID int, req policy.DrawRequest, verified bool) (*policy.Result, error) {
	result, err := policy.DrawBatch(DB.WithContext(ctx), userID, req, time.Now(), verified)
	if err != nil || result.Replay || result.Record.QuotaAwarded <= 0 {
		return result, err
	}
	award := result.Record.QuotaAwarded
	syncCreditUserQuotaCache(userID, award, "lucky draw")
	if result.Record.DrawCount > 1 {
		RecordLog(userID, LogTypeSystem, common.NewMessage("Lucky draw #{{draw_id}} ({{draws}} draws), base {{base}}, bonus {{bonus}}, {{quota}} credited to wallet", map[string]any{
			"draw_id": result.Record.ID,
			"draws":   result.Record.DrawCount,
			"base":    logger.FormatQuota(award - result.Record.BonusQuota),
			"bonus":   logger.FormatQuota(result.Record.BonusQuota),
			"quota":   logger.FormatQuota(award),
		}))
		return result, nil
	}
	RecordLog(userID, LogTypeSystem, common.NewMessage("Lucky draw #{{draw_id}}, {{quota}} credited to wallet", map[string]any{
		"draw_id": result.Record.ID,
		"quota":   logger.FormatQuota(award),
	}))
	return result, nil
}
