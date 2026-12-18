package policy

import (
	"errors"
	"math/big"
	"time"

	"github.com/QuantumNous/new-api/common"
	payments "github.com/QuantumNous/new-api/extensions/checkin/policy"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

const SpendStartsAt int64 = 1797436800 // 2026-12-17 00:00 Asia/Shanghai

// Existing receipts keep their original rule, including fractional credit
// and receipts recorded while drawing was off.
func upgradeToSpend(tx *gorm.DB, s Settings) error {
	s.SchemeVersion, s.Version, s.RechargeMode, s.IncludeSubscriptions = 3, s.Version+1, "spend", false
	if err := tx.Save(&s).Error; err != nil {
		return err
	}
	var receipts []payments.PaymentRecord
	if s.Enabled {
		query := tx.Where("paid_at >= ? AND historical = ? AND source IN ?", max(SpendStartsAt, s.StartsAt), false, []string{payments.PaymentSourceTopUp, payments.PaymentSourceRedemption}).
			Where("id NOT IN (?)", tx.Model(&ChancePayment{}).Select("payment_id"))
		if s.EndsAt > 0 {
			query = query.Where("paid_at < ?", s.EndsAt)
		}
		if err := query.Order("paid_at, id").Find(&receipts).Error; err != nil {
			return err
		}
		for _, receipt := range receipts {
			if err := recordPayment(tx, s, receipt); err != nil {
				return err
			}
		}
	}
	detail, err := common.Marshal(map[string]any{"scheme_version": s.SchemeVersion, "spend_starts_at": SpendStartsAt, "new_receipts": len(receipts)})
	if err != nil {
		return err
	}
	return tx.Create(&Audit{Action: "scheme_upgrade", Detail: string(detail), CreatedAt: time.Now().Unix()}).Error
}

func recordPrincipal(tx *gorm.DB, entry ChancePayment, net decimal.Decimal) error {
	previous := entry.NetAmount
	entry.NetAmount, entry.UpdatedAt = net.String(), time.Now().Unix()
	if err := tx.Save(&entry).Error; err != nil {
		return err
	}
	if !entry.Included || previous == entry.NetAmount {
		return nil
	}
	var cursor SpendCursor
	err := tx.First(&cursor, "user_id = ?", entry.UserID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return tx.Create(&SpendCursor{UserID: entry.UserID, StartAt: entry.PaidAt}).Error
	}
	if err != nil {
		return err
	}
	if entry.PaidAt > cursor.Through && entry.PaidAt >= cursor.StartAt && entry.Units == "0" {
		return nil
	}
	// A late receipt can move the start of the matching window backwards.
	if entry.PaidAt < cursor.StartAt {
		cursor.StartAt, cursor.Through = entry.PaidAt, 0
		cursor.Revision++
		if err := tx.Save(&cursor).Error; err != nil {
			return err
		}
	}
	return matchSpend(tx, entry.UserID, entry)
}

func (entry ChancePayment) spendTerms() (net, rate, threshold, units *big.Rat, err error) {
	net, okNet := new(big.Rat).SetString(entry.NetAmount)
	rate, okRate := new(big.Rat).SetString(entry.CNYPerUSD)
	threshold, okThreshold := new(big.Rat).SetString(entry.ThresholdAmount)
	units, okUnits := new(big.Rat).SetString(entry.Units)
	if !okNet || !okRate || !okThreshold || !okUnits || net.Sign() < 0 || rate.Sign() <= 0 || threshold.Sign() <= 0 || units.Sign() < 0 {
		err = ErrUnavailable
	}
	return
}

// Spend the oldest eligible principal first. Each interval can only use orders
// that existed at its start. Discard excess spend before the next payment.
// Replay persisted net charges on refunds, never the user's current balance.
func matchSpend(tx *gorm.DB, userID int, source ChancePayment) error {
	var orders []ChancePayment
	if err := tx.Where("user_id = ? AND mode = ? AND included = ?", userID, "spend", true).Order("paid_at, payment_id").Find(&orders).Error; err != nil {
		return err
	}
	if common.QuotaPerUnit <= 0 {
		return ErrUnavailable
	}
	quotaUnit := decimal.NewFromFloat(common.QuotaPerUnit).Rat()
	delta := new(big.Rat)
	available := new(big.Rat)
	next := 0
	for i := range orders {
		entry := &orders[i]
		net, rate, threshold, previous, err := entry.spendTerms()
		if err != nil {
			return err
		}
		if entry.Currency == "USD" {
			rate.SetInt64(1)
		}
		needed := new(big.Rat).Quo(net, rate)
		if next <= i {
			next = i
			available.SetInt64(0)
		}
		for available.Cmp(needed) < 0 && next < len(orders) {
			query := tx.Model(&SpendCharge{}).Where("user_id = ? AND charged_at >= ?", userID, orders[next].PaidAt)
			next++
			if next < len(orders) {
				query = query.Where("charged_at < ?", orders[next].PaidAt)
			}
			var quota int64
			if err := query.Select("COALESCE(SUM(CASE WHEN quota > refunded THEN quota - refunded ELSE 0 END), 0)").Scan(&quota).Error; err != nil {
				return err
			}
			available.Add(available, new(big.Rat).Quo(big.NewRat(quota, 1), quotaUnit))
		}
		if available.Cmp(needed) < 0 {
			needed.Set(available)
		}
		available.Sub(available, needed)
		matched := new(big.Rat).Mul(needed, rate)
		units := new(big.Rat).Quo(matched, threshold)
		if units.Cmp(previous) == 0 {
			continue
		}
		delta.Add(delta, new(big.Rat).Sub(units, previous))
		entry.MatchedAmount, entry.Units = displayAmount(matched), units.RatString()
		if err := tx.Save(entry).Error; err != nil {
			return err
		}
	}
	return applyChanceDelta(tx, userID, delta, source)
}

func displayAmount(value *big.Rat) string {
	return decimal.NewFromBigRat(value, 16).String()
}

// Each remaining receipt still earns at its original threshold. Only the
// shortfall that needs a new payment is priced under today's rule.
func (data *DashboardData) spendProgress(tx *gorm.DB, userID int, fraction, currentThreshold *big.Rat) error {
	var orders []ChancePayment
	if err := tx.Where("user_id = ? AND mode = ? AND included = ?", userID, "spend", true).Order("paid_at, payment_id").Find(&orders).Error; err != nil {
		return err
	}
	total := new(big.Rat)
	remaining := new(big.Rat)
	needed := new(big.Rat).Sub(big.NewRat(1, 1), fraction)
	for _, entry := range orders {
		amount, rate, threshold, units, err := entry.spendTerms()
		if err != nil {
			return err
		}
		amount.Sub(amount, units.Mul(units, threshold))
		if entry.Currency != data.Rules.Currency {
			if data.Rules.Currency == "USD" {
				rate.Inv(rate)
			}
			amount.Mul(amount, rate)
			threshold.Mul(threshold, rate)
		}
		total.Add(total, amount)
		credit := new(big.Rat).Quo(amount, threshold)
		if credit.Cmp(needed) > 0 {
			credit.Set(needed)
		}
		needed.Sub(needed, credit)
		remaining.Add(remaining, credit.Mul(credit, threshold))
	}
	data.AvailablePrincipal = displayAmount(total)
	data.RemainingAmount = displayAmount(remaining.Add(remaining, needed.Mul(needed, currentThreshold)))
	return nil
}
