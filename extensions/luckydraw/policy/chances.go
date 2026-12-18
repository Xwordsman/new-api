package policy

import (
	"errors"
	"math/big"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	payments "github.com/QuantumNous/new-api/extensions/checkin/policy"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

const maxChances = 1_000_000_000_000 // Below the exact JSON integer limit.

type ChanceAdjustment struct {
	ID         int    `json:"id" gorm:"primaryKey"`
	UserID     int    `json:"user_id" gorm:"uniqueIndex:idx_lucky_adjustment"`
	RequestKey string `json:"request_key" gorm:"type:varchar(64);uniqueIndex:idx_lucky_adjustment"`
	Delta      int64  `json:"delta"`
	Reason     string `json:"reason" gorm:"type:varchar(500)"`
	ActorID    int    `json:"actor_id"`
	CreatedAt  int64  `json:"created_at"`
}

func (ChanceAdjustment) TableName() string { return "extension_lucky_draw_adjustments" }

// ChanceBalance uses exact rational arithmetic: three payments of 50/3 cannot
// lose a chance through decimal division. Old daily attempts never become debt.
func ChanceBalance(a Account) (int64, error) {
	units := a.EarnedUnits
	if units == "" {
		units = "0"
	}
	r, ok := new(big.Rat).SetString(units)
	if !ok || r.Sign() < 0 {
		return 0, ErrUnavailable
	}
	whole := new(big.Int).Quo(r.Num(), r.Denom())
	if !whole.IsInt64() || whole.Int64() > maxChances || a.ManualChances < -maxChances || a.ManualChances > maxChances || a.SpentChances < 0 || a.SpentChances > maxChances {
		return 0, ErrUnavailable
	}
	return whole.Int64() + a.ManualChances - a.SpentChances, nil
}

// RecordChancePayment is called inside the shared payment lock and transaction.
// Each fact freezes whether it counts and its earning rule on first receipt.
func RecordChancePayment(tx *gorm.DB, p payments.PaymentRecord) error {
	s, err := lockSettings(tx)
	if err != nil {
		return err
	}
	return recordPayment(tx, s, p)
}

func recordPayment(tx *gorm.DB, s Settings, p payments.PaymentRecord) error {
	var entry ChancePayment
	err := tx.First(&entry, "payment_id = ?", p.ID).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	if entry.PaymentID == 0 {
		if p.Historical || (s.RechargeMode == "spend" && p.PaidAt < SpendStartsAt) || (s.RechargeMode == "lifetime" && (p.ID <= s.CutoverPaymentID || p.PaidAt < s.CutoverAt)) {
			return nil
		}
		included := s.Enabled && p.PaidAt >= s.StartsAt && (s.EndsAt == 0 || p.PaidAt < s.EndsAt) && (p.Source != payments.PaymentSourceSubscription || s.IncludeSubscriptions)
		entry = ChancePayment{PaymentID: p.ID, UserID: p.UserID, TradeNo: p.TradeNo, Included: included, ThresholdAmount: s.ThresholdAmount, Currency: s.Currency, Units: "0", NetAmount: "0", SettingsVersion: s.Version, CreatedAt: time.Now().Unix()}
		entry.Mode, entry.PaidAt, entry.CNYPerUSD = s.RechargeMode, p.PaidAt, p.CNYPerUSD
	}
	if entry.UserID != p.UserID {
		return ErrUnavailable
	}
	net := decimal.Zero
	if entry.Included && p.Status == payments.PaymentStatusPriced {
		net, err = payments.PaymentNetValue(p, entry.Currency)
		if err != nil {
			return err
		}
	}
	if entry.Mode == "spend" {
		return recordPrincipal(tx, entry, net)
	}
	threshold, ok := new(big.Rat).SetString(entry.ThresholdAmount)
	if !ok || threshold.Sign() <= 0 {
		return ErrUnavailable
	}
	units := new(big.Rat).Quo(net.Rat(), threshold)
	previous, ok := new(big.Rat).SetString(entry.Units)
	if !ok {
		return ErrUnavailable
	}
	delta := new(big.Rat).Sub(units, previous)
	entry.NetAmount, entry.Units, entry.UpdatedAt = net.String(), units.RatString(), time.Now().Unix()
	if err := tx.Save(&entry).Error; err != nil {
		return err
	}
	return applyChanceDelta(tx, p.UserID, delta, entry)
}

func applyChanceDelta(tx *gorm.DB, userID int, delta *big.Rat, source ChancePayment) error {
	if delta.Sign() == 0 {
		return nil
	}
	a := Account{UserID: userID, State: "active"}
	if err := tx.First(&a, "user_id = ?", userID).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	if a.EarnedUnits == "" {
		a.EarnedUnits = "0"
	}
	earned, ok := new(big.Rat).SetString(a.EarnedUnits)
	if !ok {
		return ErrUnavailable
	}
	a.EarnedUnits = earned.Add(earned, delta).RatString()
	balance, err := ChanceBalance(a)
	if err != nil {
		return err
	}
	if delta.Sign() < 0 && balance < 0 {
		a.State, a.Reason, a.UpdatedBy, a.UpdatedAt = "paused", "Recharge refund affected spent draw chances; administrator review required", 0, time.Now().Unix()
		if source.PaymentID == 0 {
			a.Reason = "Usage refund affected spent draw chances; administrator review required"
		}
		detail, err := common.Marshal(map[string]any{"payment_id": source.PaymentID, "trade_no": source.TradeNo, "chance_debt": -balance})
		if err != nil {
			return err
		}
		if err := tx.Create(&Audit{UserID: userID, Action: "refund_review", Detail: string(detail), CreatedAt: a.UpdatedAt}).Error; err != nil {
			return err
		}
	}
	return tx.Save(&a).Error
}

// AdjustChances is an audited, idempotent correction, never a wallet mutation.
func AdjustChances(db *gorm.DB, userID, actor int, key string, delta int64, reason string) (Account, error) {
	var a Account
	reason = strings.TrimSpace(reason)
	if userID < 1 || actor < 1 || !requestPattern.MatchString(key) || delta == 0 || delta < -1_000_000 || delta > 1_000_000 || utf8.RuneCountInString(reason) < 3 || utf8.RuneCountInString(reason) > 500 {
		return a, ErrInvalid
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		if _, err := lockSettings(tx); err != nil {
			return err
		}
		var user HostUser
		if err := tx.First(&user, userID).Error; err != nil {
			return ErrAccount
		}
		a = Account{UserID: userID, State: "active"}
		if err := tx.First(&a, "user_id = ?", userID).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		var previous ChanceAdjustment
		err := tx.Where("user_id = ? AND request_key = ?", userID, key).Take(&previous).Error
		if err == nil {
			if previous.ActorID != actor || previous.Delta != delta || previous.Reason != reason {
				return ErrConflict
			}
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		a.ManualChances += delta
		balance, err := ChanceBalance(a)
		if err != nil {
			return err
		}
		if delta < 0 && balance < 0 {
			return ErrAttempts
		}
		a.UpdatedBy, a.UpdatedAt = actor, time.Now().Unix()
		if err := tx.Save(&a).Error; err != nil {
			return err
		}
		return tx.Create(&ChanceAdjustment{UserID: userID, RequestKey: key, Delta: delta, Reason: reason, ActorID: actor, CreatedAt: a.UpdatedAt}).Error
	})
	if err == nil {
		balance, _ := ChanceBalance(a)
		a.RemainingChances = max(0, balance)
	}
	return a, err
}
