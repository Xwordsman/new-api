package model

import (
	"context"
	"database/sql"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/luckydraw/policy"
	"github.com/QuantumNous/new-api/logger"
	"gorm.io/gorm"
)

// ReadLuckyDrawSpend reads wallet settlements from the configured log store.
// Async tasks use their final cost in the primary DB, never the submission log.
func ReadLuckyDrawSpend(db *gorm.DB, userID int, start, end int64) ([]policy.SpendEvent, error) {
	if LOG_DB == nil {
		return nil, policy.ErrUnavailable
	}
	rows, err := LOG_DB.WithContext(db.Statement.Context).Model(&Log{}).
		Select("request_id", "created_at", "type", "quota", "other").
		Where("user_id = ? AND created_at >= ? AND created_at <= ?", userID, start, end).
		Where("quota > 0 AND request_id <> '' AND ((type = ? AND token_id > 0) OR type = ?)", LogTypeConsume, LogTypeRefund).
		Order("created_at").Rows()
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var events []policy.SpendEvent
	for rows.Next() {
		var event policy.SpendEvent
		var kind int
		var other sql.NullString
		if err := rows.Scan(&event.ID, &event.At, &kind, &event.Quota, &other); err != nil {
			return nil, err
		}
		event.Refund = kind == LogTypeRefund
		if !event.Refund {
			var info struct {
				walletChargeInfo
				TaskID         string `json:"task_id"`
				SubscriptionID int    `json:"subscription_id"`
			}
			if other.String != "" && common.UnmarshalJsonStr(other.String, &info) != nil {
				continue
			}
			if info.TaskID != "" || info.SubscriptionID > 0 {
				continue
			}
			event.Quota = info.walletCharge(event.Quota)
		}
		if event.Quota > 0 {
			events = append(events, event)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var tasks []Task
	if err := db.Select("task_id", "finish_time", "status", "quota", "private_data").
		Where("user_id = ? AND finish_time <= ? AND (finish_time >= ? OR updated_at >= ?)", userID, end, start, start).
		Find(&tasks).Error; err != nil {
		return nil, err
	}
	for _, task := range tasks {
		if task.TaskID == "" {
			continue
		}
		quota := 0
		if task.FinishTime > 0 && task.Status == TaskStatusSuccess && task.PrivateData.TokenId > 0 && task.PrivateData.SubscriptionId == 0 && (task.PrivateData.BillingSource == "" || task.PrivateData.BillingSource == "wallet") {
			quota = max(0, task.Quota)
		}
		events = append(events, policy.SpendEvent{ID: task.TaskID, At: task.FinishTime, Task: true, Quota: quota})
	}
	return events, nil
}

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
