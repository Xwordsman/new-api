package model

import (
	"database/sql"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/checkin/policy"
	"gorm.io/gorm"
)

// Checkin 签到记录
type Checkin struct {
	Id           int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId       int    `json:"user_id" gorm:"not null;uniqueIndex:idx_user_checkin_date"`
	CheckinDate  string `json:"checkin_date" gorm:"type:varchar(10);not null;uniqueIndex:idx_user_checkin_date"` // 格式: YYYY-MM-DD
	QuotaAwarded int    `json:"quota_awarded" gorm:"not null"`
	CreatedAt    int64  `json:"created_at" gorm:"bigint"`
}

// CheckinRecord 用于API返回的签到记录（不包含敏感字段）
type CheckinRecord struct {
	CheckinDate  string `json:"checkin_date"`
	QuotaAwarded int    `json:"quota_awarded"`
}

func (Checkin) TableName() string {
	return "checkins"
}

// ReadCheckinActivity counts successful API requests using net wallet charges.
// The per-request minimum applies only to the count, never to daily spend.
func ReadCheckinActivity(db *gorm.DB, userID int, start, end int64, minRequestQuota int) (policy.ActivityProgress, error) {
	var progress policy.ActivityProgress
	if LOG_DB == nil {
		return progress, policy.ErrUnavailable
	}
	rows, err := LOG_DB.WithContext(db.Statement.Context).Model(&Log{}).
		Select("request_id", "type", "quota", "other").
		Where("user_id = ? AND created_at >= ? AND created_at <= ?", userID, start, end).
		Where("quota > 0 AND request_id <> '' AND ((type = ? AND token_id > 0) OR type = ?)", LogTypeConsume, LogTypeRefund).
		Rows()
	if err != nil {
		return progress, err
	}
	defer rows.Close()
	type charge struct{ paid, refunded int }
	charges := make(map[string]charge)
	for rows.Next() {
		var id string
		var kind, quota int
		var other sql.NullString
		if err := rows.Scan(&id, &kind, &quota, &other); err != nil {
			return progress, err
		}
		entry := charges[id]
		if kind == LogTypeRefund {
			entry.refunded += min(quota, common.MaxWalletQuota-entry.refunded)
		} else {
			var info walletChargeInfo
			if other.String == "" || common.UnmarshalJsonStr(other.String, &info) == nil {
				entry.paid = max(entry.paid, info.walletCharge(quota))
			}
		}
		charges[id] = entry
	}
	if err := rows.Err(); err != nil {
		return progress, err
	}
	// Task logs can contain both a provisional charge and a later adjustment
	// under different request IDs. Count the completed task once on finish day.
	var tasks []Task
	if err := db.Select("task_id", "quota", "private_data").
		Where("user_id = ? AND status = ? AND finish_time >= ? AND finish_time <= ? AND quota > 0", userID, TaskStatusSuccess, start, end).
		Find(&tasks).Error; err != nil {
		return progress, err
	}
	for _, task := range tasks {
		if task.TaskID == "" || task.PrivateData.TokenId <= 0 || task.PrivateData.SubscriptionId > 0 ||
			(task.PrivateData.BillingSource != "" && task.PrivateData.BillingSource != "wallet") {
			continue
		}
		charges["task:"+task.TaskID] = charge{paid: task.Quota}
	}
	for _, entry := range charges {
		net := entry.paid - entry.refunded
		if net <= 0 {
			continue
		}
		progress.SpendQuota += min(net, common.MaxWalletQuota-progress.SpendQuota)
		if net >= minRequestQuota {
			progress.Requests++
		}
	}
	return progress, nil
}

type walletChargeInfo struct {
	Task         bool `json:"is_task"`
	EmptyFailure bool `json:"empty_failure"`
	Stream       struct {
		Status string `json:"status"`
	} `json:"stream_status"`
	Source string `json:"billing_source"`
	Wallet int    `json:"wallet_quota_deducted"`
}

func (info walletChargeInfo) walletCharge(quota int) int {
	if info.Task || info.EmptyFailure || (info.Stream.Status != "" && info.Stream.Status != "ok") {
		return 0
	}
	switch info.Source {
	case "", "wallet":
		return quota
	case "promotional":
		return min(quota, info.Wallet)
	default:
		return 0
	}
}

// GetUserCheckinRecords 获取用户在指定日期范围内的签到记录
func GetUserCheckinRecords(userId int, startDate, endDate string) ([]Checkin, error) {
	var records []Checkin
	err := DB.Where("user_id = ? AND checkin_date >= ? AND checkin_date <= ?",
		userId, startDate, endDate).
		Order("checkin_date DESC").
		Find(&records).Error
	return records, err
}

// HasCheckedInToday 检查用户今天是否已签到
func HasCheckedInToday(userId int) (bool, error) {
	settings, err := policy.GetSettings(DB)
	if err != nil {
		return false, err
	}
	return policy.CheckinToday(DB, userId, settings, time.Now())
}

// UserCheckin uses one atomic qualification, history, reward, and wallet
// transaction in every database. CAPTCHA proof is supplied by the handler.
func UserCheckin(userId int, verificationPassed ...bool) (*Checkin, error) {
	value, err := policy.Claim(DB, ReadCheckinActivity, userId, time.Now(), verificationPassed...)
	if err != nil {
		return nil, err
	}
	syncCreditUserQuotaCache(userId, value.QuotaAwarded, "daily check-in")
	return &Checkin{Id: value.ID, UserId: value.UserID, CheckinDate: value.CheckinDate, QuotaAwarded: value.QuotaAwarded, CreatedAt: value.CreatedAt}, nil
}

// GetUserCheckinStats 获取用户签到统计信息
func GetUserCheckinStats(userId int, month string) (map[string]any, error) {
	stats, records, err := policy.ReadHistory(DB, userId, month)
	if err != nil {
		return nil, err
	}
	hasCheckedToday, err := HasCheckedInToday(userId)
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"total_quota":      stats.TotalQuota,
		"total_checkins":   stats.TotalCheckins,
		"checkin_count":    stats.MonthCheckins,
		"checked_in_today": hasCheckedToday,
		"records":          records,
	}, nil
}
