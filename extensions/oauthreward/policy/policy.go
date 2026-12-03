// Package policy owns third-party signup rewards without depending on host
// authentication models. All grants run in the account-creation transaction.
package policy

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"math"
	"regexp"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/registrationrisk/guard"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrInvalid    = common.NewMessage("Invalid signup reward settings or review reason")
	ErrConflict   = common.NewMessage("Signup reward changed or was already processed. Refresh and try again.")
	ErrWallet     = common.NewMessage("Signup reward cannot be credited to this account")
	amountPattern = regexp.MustCompile(`^(0|[1-9][0-9]{0,4})(\.[0-9]{1,6})?$`)
)

type Setting struct {
	ProviderKey string `gorm:"primaryKey;size:100" json:"provider_key"`
	Enabled     bool   `json:"enabled"`
	AmountUSD   string `gorm:"size:24" json:"amount_usd"`
	Quota       int    `json:"-"`
	Revision    int64  `json:"revision"`
	UpdatedAt   int64  `gorm:"autoUpdateTime:false" json:"updated_at"`
	UpdatedBy   int    `json:"updated_by"`
}

func (Setting) TableName() string { return "extension_oauth_reward_settings" }

type Reward struct {
	UserID       int    `gorm:"primaryKey;autoIncrement:false" json:"user_id"`
	ProviderKey  string `gorm:"size:100;index" json:"provider_key"`
	ProviderName string `gorm:"size:100" json:"provider_name"`
	IdentityHash string `gorm:"size:64;uniqueIndex" json:"-"`
	AmountUSD    string `gorm:"size:24" json:"amount_usd"`
	Quota        int    `json:"-"`
	Revision     int64  `json:"revision"`
	State        string `gorm:"size:16;index" json:"state"`
	RiskReason   string `gorm:"type:text" json:"risk_reason"`
	CreatedAt    int64  `gorm:"index" json:"created_at"`
	CreditedAt   int64  `json:"credited_at"`
	ReviewedAt   int64  `json:"reviewed_at"`
	ReviewedBy   int    `json:"reviewed_by"`
	ReviewReason string `gorm:"size:500" json:"review_reason"`
}

func (Reward) TableName() string { return "extension_oauth_rewards" }

type Audit struct {
	ID          int    `gorm:"primaryKey" json:"id"`
	ActorID     int    `json:"actor_id"`
	ProviderKey string `gorm:"size:100" json:"provider_key"`
	UserID      int    `json:"user_id"`
	Action      string `gorm:"size:24" json:"action"`
	Detail      string `gorm:"type:text" json:"detail"`
	CreatedAt   int64  `json:"created_at"`
}

func (Audit) TableName() string { return "extension_oauth_reward_audits" }

func Migrate(db *gorm.DB) error { return db.AutoMigrate(&Setting{}, &Reward{}, &Audit{}) }

// USD amounts are bounded to $10,000 and exact wallet units, never silently
// rounded into a different promised reward. The configured conversion is
// snapshotted with the amount when settings are saved.
func ParseAmount(value string) (string, int, error) {
	value = strings.TrimSpace(value)
	if !amountPattern.MatchString(value) {
		return "", 0, ErrInvalid
	}
	amount, err := decimal.NewFromString(value)
	if err != nil || amount.GreaterThan(decimal.NewFromInt(10000)) {
		return "", 0, ErrInvalid
	}
	if math.IsNaN(common.QuotaPerUnit) || math.IsInf(common.QuotaPerUnit, 0) {
		return "", 0, ErrInvalid
	}
	units := decimal.NewFromFloat(common.QuotaPerUnit)
	if !units.IsPositive() {
		return "", 0, ErrInvalid
	}
	quotaValue := amount.Mul(units)
	if !quotaValue.Equal(quotaValue.Truncate(0)) {
		return "", 0, ErrInvalid
	}
	quota, err := common.WalletQuotaFromDecimalStrict(quotaValue)
	if err != nil || quota < 0 {
		return "", 0, ErrInvalid
	}
	return amount.String(), quota, nil
}

func SaveSetting(db *gorm.DB, actorID int, input Setting, now time.Time) (Setting, error) {
	amount, quota, err := ParseAmount(input.AmountUSD)
	if err != nil || actorID <= 0 || input.Revision < 0 {
		return Setting{}, ErrInvalid
	}
	input.AmountUSD, input.Quota = amount, quota
	err = db.Transaction(func(tx *gorm.DB) error {
		initial := Setting{ProviderKey: input.ProviderKey, AmountUSD: "0"}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&initial).Error; err != nil {
			return err
		}
		updated := tx.Model(&Setting{}).Where("provider_key = ? AND revision = ?", input.ProviderKey, input.Revision).
			Updates(map[string]any{"enabled": input.Enabled, "amount_usd": amount, "quota": quota, "revision": gorm.Expr("revision + 1"), "updated_at": now.Unix(), "updated_by": actorID})
		if updated.Error != nil {
			return updated.Error
		}
		if updated.RowsAffected != 1 {
			return ErrConflict
		}
		input.Revision++
		input.UpdatedAt, input.UpdatedBy = now.Unix(), actorID
		detail, err := common.Marshal(input)
		if err != nil {
			return err
		}
		return tx.Create(&Audit{ActorID: actorID, ProviderKey: input.ProviderKey, Action: "settings", Detail: string(detail), CreatedAt: now.Unix()}).Error
	})
	return input, err
}

type signupKey struct{}
type signup struct {
	Setting                    Setting
	ProviderName, IdentityHash string
}

// WithSignup is called only after the provider identity has been verified, and
// only on the new-account branch. No public API accepts a reward claim.
func WithSignup(tx *gorm.DB, key, name, subject string) (*gorm.DB, error) {
	var s Setting
	err := tx.Where("provider_key = ?", key).Take(&s).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return tx, nil
	}
	if err != nil {
		return nil, err
	}
	if !s.Enabled {
		return tx, nil
	}
	if subject == "" || len(subject) > 4096 {
		return nil, ErrInvalid
	}
	hash := sha256.Sum256([]byte(key + "\x00" + subject))
	tx = tx.WithContext(context.WithValue(tx.Statement.Context, signupKey{}, signup{Setting: s, ProviderName: name, IdentityHash: hex.EncodeToString(hash[:])}))
	return guard.WithoutSignupBonus(tx), nil
}

func OverridesSignupQuota(tx *gorm.DB) bool {
	_, ok := tx.Statement.Context.Value(signupKey{}).(signup)
	return ok
}

func AfterSignup(tx *gorm.DB, userID int, now time.Time) (int, error) {
	claim, ok := tx.Statement.Context.Value(signupKey{}).(signup)
	if !ok || claim.Setting.Quota == 0 {
		return 0, nil
	}
	if claim.Setting.Quota < 0 || claim.Setting.Quota > common.MaxWalletQuota {
		return 0, ErrInvalid
	}
	r := Reward{UserID: userID, ProviderKey: claim.Setting.ProviderKey, ProviderName: claim.ProviderName,
		IdentityHash: claim.IdentityHash, AmountUSD: claim.Setting.AmountUSD, Quota: claim.Setting.Quota,
		Revision: claim.Setting.Revision, State: "credited", CreatedAt: now.Unix(), CreditedAt: now.Unix()}
	var account guard.Account
	err := tx.Where("user_id = ?", userID).Take(&account).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return 0, err
	}
	if err == nil && account.State != "active" {
		r.State, r.CreditedAt, r.RiskReason = "pending", 0, "Registration risk requires review"
		var event guard.Event
		if err := tx.Where("id = ?", account.EventID).Take(&event).Error; err != nil {
			return 0, err
		}
		if event.Reasons != "" {
			r.RiskReason = event.Reasons
		}
	}
	created := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&r)
	if created.Error != nil {
		return 0, created.Error
	}
	if created.RowsAffected != 1 {
		return 0, ErrConflict
	}
	if r.State == "pending" {
		return 0, nil
	}
	if err := creditWallet(tx, userID, r.Quota); err != nil {
		return 0, err
	}
	return r.Quota, nil
}

func creditWallet(tx *gorm.DB, userID, quota int) error {
	if quota <= 0 || quota > common.MaxWalletQuota {
		return ErrInvalid
	}
	result := tx.Table("users").Where("id = ? AND status = ? AND deleted_at IS NULL AND quota <= ?", userID, common.UserStatusEnabled, common.MaxWalletQuota-quota).
		UpdateColumn("quota", gorm.Expr("quota + ?", quota))
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrWallet
	}
	return nil
}

// Review is deliberately independent from registration/referral review. A
// pending award is never automatically released, even if risk controls change.
func Review(db *gorm.DB, actorID, userID int, approve bool, reason string, now time.Time) (int, error) {
	reason = strings.TrimSpace(reason)
	if actorID <= 0 || userID <= 0 || len([]rune(reason)) < 3 || len(reason) > 500 {
		return 0, ErrInvalid
	}
	credited := 0
	err := db.Transaction(func(tx *gorm.DB) error {
		state := "rejected"
		if approve {
			state = "credited"
		}
		values := map[string]any{"state": state, "reviewed_at": now.Unix(), "reviewed_by": actorID, "review_reason": reason}
		if approve {
			values["credited_at"] = now.Unix()
		}
		updated := tx.Model(&Reward{}).Where("user_id = ? AND state = ?", userID, "pending").Updates(values)
		if updated.Error != nil {
			return updated.Error
		}
		if updated.RowsAffected != 1 {
			return ErrConflict
		}
		var r Reward
		if err := tx.Where("user_id = ?", userID).Take(&r).Error; err != nil {
			return err
		}
		if approve {
			if err := creditWallet(tx, userID, r.Quota); err != nil {
				return err
			}
			credited = r.Quota
		}
		return tx.Create(&Audit{ActorID: actorID, UserID: userID, ProviderKey: r.ProviderKey, Action: state, Detail: reason, CreatedAt: now.Unix()}).Error
	})
	if err != nil {
		return 0, err
	}
	return credited, nil
}
