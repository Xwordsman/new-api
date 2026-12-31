// Package newyear holds the campaign terms shared by the event center,
// invitation bindings and the redemption transaction.
package newyear

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	OptionKey        = "EventCenterSettings"
	Slug             = "new-year-2027"
	Enrollment       = "new_year_2027_invited"
	Start      int64 = 1798732800 // 2027-01-01 00:00 Asia/Shanghai
	Day        int64 = 86400
	End              = Start + 3*Day
)

// Invitation includes the original signup balance, before later top-ups or usage.
type Invitation struct {
	InviterID    int `json:"inviter_id"`
	InitialQuota int `json:"initial_quota"`
}

// Read the same committed switch as the event page, even on a different node.
func Active(tx *gorm.DB, at int64) (bool, error) {
	if at < Start || at >= End {
		return false, nil
	}
	var row struct{ Value string }
	if err := tx.Table("options").Select("value").Where(clause.Eq{Column: "key", Value: OptionKey}).Limit(1).Find(&row).Error; err != nil {
		return false, err
	}
	var settings struct {
		Enabled bool `json:"new_year"`
	}
	if row.Value == "" {
		return false, nil
	}
	if err := common.UnmarshalJsonStr(row.Value, &settings); err != nil {
		return false, err
	}
	return settings.Enabled, nil
}

// SaleCredit only tops up the difference on a standard 1:1 CNY card.
// Pre-bonused cards keep the larger value. The original receipt stays intact.
func SaleCredit(tx *gorm.DB, at int64, currency, amount string, quota int) (int, error) {
	if currency != "CNY" {
		return quota, nil
	}
	active, err := Active(tx, at)
	if err != nil || !active {
		return quota, err
	}
	paid, err := decimal.NewFromString(amount)
	if err != nil {
		return 0, err
	}
	principal := paid.Mul(decimal.NewFromFloat(common.QuotaPerUnit))
	if principal.GreaterThan(decimal.NewFromInt(int64(quota))) {
		return quota, nil
	}
	target, err := common.WalletQuotaFromDecimalStrict(principal.Mul(decimal.New(105, -2)))
	if err != nil {
		return 0, err
	}
	return max(quota, target), nil
}
