package policy

import (
	"errors"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	payments "github.com/QuantumNous/new-api/extensions/checkin/policy"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrInvalid      = common.NewMessage("Invalid lucky draw parameters")
	ErrConflict     = common.NewMessage("Lucky draw settings changed. Reload before continuing.")
	ErrBonusChanged = common.NewMessage("The bonus limit was reached. Refresh to continue with base rewards.")
	ErrInsufficient = common.NewMessage("Insufficient chances for this multi-draw")
	ErrDisabled     = common.NewMessage("Lucky draw is not enabled")
	ErrUnavailable  = common.NewMessage("Lucky draw is temporarily unavailable")
	ErrAccount      = common.NewMessage("Lucky draw is unavailable for this account")
	ErrPaused       = common.NewMessage("Lucky draw is paused for this account")
	ErrRisk         = common.NewMessage("Lucky draw is unavailable while the account is under review")
	ErrPayment      = common.NewMessage("Lucky draw recharge requirement has not been met")
	ErrExpired      = common.NewMessage("Lucky draw qualification has expired")
	ErrSchedule     = common.NewMessage("Lucky draw is outside the activity period")
	ErrGroup        = common.NewMessage("Your group cannot participate in this lucky draw")
	ErrAttempts     = common.NewMessage("No lucky draw chances remain")
	ErrStock        = common.NewMessage("Lucky draw is paused because a prize is out of stock")
	ErrBudget       = common.NewMessage("Lucky draw is paused because its budget cannot cover every prize")
	ErrCap          = common.NewMessage("Your lucky draw reward limit cannot cover every prize")
	ErrWallet       = common.NewMessage("Wallet quota limit exceeded")
	ErrVerify       = common.NewMessage("Complete human verification before drawing")
	ErrVerifyConfig = common.NewMessage("Lucky draw human verification is not configured")
)

// Lowercase identifiers keep uniqueness identical on case-insensitive MySQL
// collations and case-sensitive PostgreSQL/SQLite indexes.
var identifier = regexp.MustCompile(`^[a-z0-9_-]{1,40}$`)
var colorPattern = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
var amountPattern = regexp.MustCompile(`^(0|[1-9][0-9]{0,12})(\.[0-9]{1,6})?$`)
var requestPattern = regexp.MustCompile(`^[a-z0-9_-]{16,64}$`)

func IsPolicyError(err error) bool {
	for _, known := range []error{ErrInvalid, ErrConflict, ErrBonusChanged, ErrInsufficient, ErrDisabled, ErrUnavailable, ErrAccount, ErrPaused, ErrRisk, ErrPayment, ErrExpired, ErrSchedule, ErrGroup, ErrAttempts, ErrStock, ErrBudget, ErrCap, ErrWallet, ErrVerify, ErrVerifyConfig} {
		if errors.Is(err, known) {
			return true
		}
	}
	return false
}

func DefaultSettings() (Settings, error) {
	settings := Settings{ID: 1, Version: 1, SchemeVersion: 3, ThresholdAmount: "50", Currency: "CNY", RechargeMode: "spend", LookbackDays: 30, Timezone: "Asia/Shanghai", FollowRegistrationRisk: true}
	for _, item := range []struct {
		amount string
		weight int
		color  string
	}{
		{"1", 700000, "#0d9488"}, {"2", 200000, "#2563eb"}, {"3", 70000, "#7c3aed"}, {"5", 20000, "#d97706"}, {"7", 8000, "#db2777"}, {"10", 2000, "#e11d48"},
	} {
		amount := decimal.RequireFromString(item.amount)
		quota, err := common.WalletQuotaFromDecimalStrict(amount.Mul(decimal.NewFromFloat(common.QuotaPerUnit)))
		if err != nil {
			return settings, err
		}
		prize := Prize{ID: "recharge_" + item.amount, Name: "$" + item.amount, Kind: "credit", Quota: quota, Weight: item.weight, Color: item.color}
		settings.Prizes = append(settings.Prizes, prize)
	}
	unit, err := common.WalletQuotaFromDecimalStrict(decimal.NewFromFloat(common.QuotaPerUnit))
	if err != nil || unit < 1 || unit > common.MaxWalletQuota/20 {
		return settings, ErrInvalid
	}
	settings.Multi = &MultiSettings{
		Enabled: true, BonusEnabled: true, UserDailyQuota: 5 * unit, SiteDailyQuota: 20 * unit,
		Tiers: []MultiTier{
			{Count: 3, Enabled: true, Weight: 50_000, BonusQuota: unit},
			{Count: 5, Enabled: true, Weight: 100_000, BonusQuota: unit},
			{Count: 10, Enabled: true, Weight: 200_000, BonusQuota: 2 * unit},
		},
	}
	return settings, nil
}

func ValidateSettings(s Settings) error {
	if s.RechargeMode != "lifetime" && s.RechargeMode != "spend" {
		return ErrInvalid
	}
	threshold, err := decimal.NewFromString(s.ThresholdAmount)
	if !amountPattern.MatchString(s.ThresholdAmount) || err != nil || threshold.GreaterThan(decimal.NewFromInt(1000000000000)) || !threshold.IsPositive() || s.Version < 1 || s.Version >= 2147483647 || (s.Currency != "CNY" && s.Currency != "USD") || s.StartsAt < 0 || s.EndsAt < 0 || s.StartsAt > 253402214400 || s.EndsAt > 253402214400 || (s.EndsAt > 0 && s.EndsAt <= s.StartsAt) || len(s.AllowedGroups) > 2000 || len(s.Timezone) > 64 || s.Timezone == "" || s.Timezone == "Local" || strings.TrimSpace(s.Timezone) != s.Timezone {
		return ErrInvalid
	}
	if _, err := time.LoadLocation(s.Timezone); err != nil {
		return ErrInvalid
	}
	if s.AllowedGroups != "" {
		for group := range strings.SplitSeq(s.AllowedGroups, ",") {
			if strings.TrimSpace(group) != group || group == "" || utf8.RuneCountInString(group) > 64 {
				return ErrInvalid
			}
		}
	}
	for _, limit := range []int{s.DailyBudgetQuota, s.TotalBudgetQuota, s.UserCapQuota} {
		if limit < 0 || limit > common.MaxWalletQuota {
			return ErrInvalid
		}
	}
	if len(s.Prizes) < 6 || len(s.Prizes) > 8 {
		return ErrInvalid
	}
	ids, total, paid := map[string]bool{}, 0, false
	for _, p := range s.Prizes {
		if !identifier.MatchString(p.ID) || ids[p.ID] || strings.TrimSpace(p.Name) == "" || utf8.RuneCountInString(p.Name) > 100 || !colorPattern.MatchString(p.Color) || p.Weight < 0 || p.Weight > ProbabilityTotal || p.Stock < 0 || p.Stock > 1000000000 || p.Quota < 0 || p.Quota > common.MaxWalletQuota {
			return ErrInvalid
		}
		if p.Kind != "credit" || p.Quota < 1 {
			return ErrInvalid
		}
		ids[p.ID], total = true, total+p.Weight
		paid = paid || (p.Kind == "credit" && p.Weight > 0)
	}
	if total != ProbabilityTotal || !paid {
		return ErrInvalid
	}
	multi := s.Multi
	if multi == nil || multi.UserDailyQuota < 1 || multi.UserDailyQuota > common.MaxWalletQuota || multi.SiteDailyQuota < 1 || multi.SiteDailyQuota > common.MaxWalletQuota || len(multi.Tiers) != len(multiCounts) {
		return ErrInvalid
	}
	for i, tier := range multi.Tiers {
		if tier.Count != multiCounts[i] || tier.Weight < 0 || tier.Weight > ProbabilityTotal || tier.BonusQuota < 1 || tier.BonusQuota > common.MaxWalletQuota {
			return ErrInvalid
		}
	}
	return nil
}

func Migrate(db *gorm.DB) error {
	if err := db.AutoMigrate(&Settings{}, &Account{}, &Pool{}, &Stock{}, &Record{}, &Audit{}, &ChancePayment{}, &ChanceAdjustment{}, &SpendCursor{}, &SpendCharge{}); err != nil {
		return err
	}
	defaults, err := DefaultSettings()
	if err != nil {
		return err
	}
	err = db.Transaction(func(tx *gorm.DB) error {
		// Serialize the cutover with successful payments and refunds.
		if _, err := payments.LockSettings(tx); err != nil {
			return err
		}
		var s Settings
		err := tx.First(&s, 1).Error
		fresh := errors.Is(err, gorm.ErrRecordNotFound)
		if err != nil && !fresh {
			return err
		}
		if fresh || s.SchemeVersion < 2 {
			if fresh {
				s = defaults
			} else {
				s.Version++
				s.SchemeVersion, s.Enabled = defaults.SchemeVersion, false
				s.ThresholdAmount, s.Currency, s.Prizes = defaults.ThresholdAmount, defaults.Currency, defaults.Prizes
			}
			s.RechargeMode, s.DailyAttempts, s.EligibilityDays, s.RenewOnRecharge = defaults.RechargeMode, 0, 0, false
			s.IncludeSubscriptions = false
			var last payments.PaymentRecord
			if err := tx.Order("id DESC").Take(&last).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
			s.CutoverPaymentID, s.CutoverAt = last.ID, time.Now().Unix()
			data, err := common.Marshal(s.Prizes)
			if err != nil {
				return err
			}
			s.PrizeJSON = string(data)
			if err := tx.Save(&s).Error; err != nil {
				return err
			}
			detail, err := common.Marshal(map[string]any{"scheme_version": s.SchemeVersion, "cutover_payment_id": s.CutoverPaymentID, "cutover_at": s.CutoverAt})
			if err != nil {
				return err
			}
			if err := tx.Create(&Audit{Action: "scheme_upgrade", Detail: string(detail), CreatedAt: s.CutoverAt}).Error; err != nil {
				return err
			}
		} else if s.SchemeVersion == 2 {
			if err := upgradeToSpend(tx, s); err != nil {
				return err
			}
		}
		if s.MultiJSON == "" {
			encoded, err := common.Marshal(defaults.Multi)
			if err != nil {
				return err
			}
			if err := tx.Model(&Settings{}).Where("id = ?", 1).UpdateColumn("multi_json", string(encoded)).Error; err != nil {
				return err
			}
		}
		return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&Pool{ID: 1}).Error
	})
	if err == nil {
		payments.PaymentChanged = RecordChancePayment
	}
	return err
}

func GetSettings(db *gorm.DB) (Settings, error) {
	var s Settings
	if err := db.First(&s, 1).Error; err != nil {
		return s, err
	}
	if err := common.UnmarshalJsonStr(s.PrizeJSON, &s.Prizes); err != nil {
		return s, err
	}
	if err := common.UnmarshalJsonStr(s.MultiJSON, &s.Multi); err != nil {
		return s, err
	}
	return s, ValidateSettings(s)
}

// Callers that inspect payment facts first acquire check-in's payment lock.
// All lottery writes then lock this singleton before accounts, risk and wallet.
func lockSettings(tx *gorm.DB) (Settings, error) {
	if tx.Dialector.Name() == "sqlite" {
		if err := tx.Model(&Settings{}).Where("id = ?", 1).UpdateColumn("version", gorm.Expr("version")).Error; err != nil {
			return Settings{}, err
		}
		return GetSettings(tx)
	}
	return GetSettings(tx.Clauses(clause.Locking{Strength: "UPDATE"}))
}

func UpdateSettings(db *gorm.DB, s Settings, actor int) (Settings, error) {
	if actor < 1 {
		return s, ErrInvalid
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		previous, err := lockSettings(tx)
		if err != nil {
			return err
		}
		// Older settings clients omit the multi-draw section.
		if s.Multi == nil {
			s.Multi = previous.Multi
		}
		if s.RechargeMode == "" {
			s.RechargeMode = previous.RechargeMode
		}
		if s.RechargeMode == "spend" {
			s.IncludeSubscriptions = false
		}
		if err := ValidateSettings(s); err != nil {
			return err
		}
		if previous.Version != s.Version {
			return ErrConflict
		}
		multi, err := common.Marshal(s.Multi)
		if err != nil {
			return err
		}
		s.MultiJSON = string(multi)
		s.ID, s.Version = 1, s.Version+1
		s.SchemeVersion, s.CutoverAt, s.CutoverPaymentID = previous.SchemeVersion, previous.CutoverAt, previous.CutoverPaymentID
		s.DailyAttempts, s.EligibilityDays, s.RenewOnRecharge = 0, 0, false
		encoded, err := common.Marshal(s.Prizes)
		if err != nil {
			return err
		}
		s.PrizeJSON = string(encoded)
		if err := tx.Save(&s).Error; err != nil {
			return err
		}
		detail, err := common.Marshal(map[string]any{"previous": previous, "current": s})
		if err != nil {
			return err
		}
		return tx.Create(&Audit{ActorID: actor, Action: "settings", Detail: string(detail), CreatedAt: time.Now().Unix()}).Error
	})
	return s, err
}
