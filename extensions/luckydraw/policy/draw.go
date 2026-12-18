package policy

import (
	"crypto/rand"
	"errors"
	"math/big"
	"slices"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	payments "github.com/QuantumNous/new-api/extensions/checkin/policy"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func ResultFor(db *gorm.DB, userID int, key string) (*Result, error) {
	if userID < 1 || !requestPattern.MatchString(key) {
		return nil, ErrInvalid
	}
	var record Record
	if err := db.Where("user_id = ? AND request_key = ?", userID, key).Take(&record).Error; errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	} else if err != nil {
		return nil, err
	}
	var snapshot Settings
	if err := common.UnmarshalJsonStr(record.Snapshot, &snapshot); err != nil {
		return nil, err
	}
	return &Result{Record: record, Prizes: snapshot.Prizes, Replay: true}, nil
}

func readState(tx *gorm.DB, userID int, settings Settings, now time.Time) (Account, Pool, error) {
	account := Account{UserID: userID, State: "active"}
	var pool Pool
	if err := tx.Where("user_id = ?", userID).Take(&account).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return account, pool, err
	}
	if err := tx.First(&pool, 1).Error; err != nil {
		return account, pool, err
	}
	if account.State != "active" && account.State != "paused" {
		return account, pool, ErrUnavailable
	}
	location, err := time.LoadLocation(settings.Timezone)
	if err != nil {
		return account, pool, err
	}
	local := now.In(location)
	next := time.Date(local.Year(), local.Month(), local.Day()+1, 0, 0, 0, 0, location).Unix()
	if now.Unix() >= pool.NextResetAt {
		pool.DailyQuota, pool.NextResetAt = 0, next
	}
	balance, err := ChanceBalance(account)
	account.RemainingChances = max(0, balance)
	return account, pool, err
}

func eligibility(tx *gorm.DB, userID int, s Settings, now time.Time, a Account, lock bool) (HostUser, error) {
	var user HostUser
	if !s.Enabled {
		return user, ErrDisabled
	}
	if now.Unix() < s.StartsAt || (s.EndsAt > 0 && now.Unix() >= s.EndsAt) {
		return user, ErrSchedule
	}
	if a.State == "paused" {
		return user, ErrPaused
	}
	query := tx
	if lock && tx.Dialector.Name() != "sqlite" {
		// Keep this scope reusable: the risk and wallet reads target different
		// tables and must not inherit each other's model or WHERE clauses.
		query = query.Clauses(clause.Locking{Strength: "UPDATE"}).Session(&gorm.Session{})
	}
	if s.FollowRegistrationRisk {
		var risk payments.RegistrationAccount
		err := query.Where("user_id = ?", userID).Take(&risk).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return user, err
		}
		if err == nil && risk.State != "active" {
			return user, ErrRisk
		}
	}
	if err := query.Where("id = ?", userID).Take(&user).Error; errors.Is(err, gorm.ErrRecordNotFound) {
		return user, ErrAccount
	} else if err != nil {
		return user, err
	}
	if user.Status != common.UserStatusEnabled {
		return user, ErrAccount
	}
	if s.AllowedGroups != "" && !slices.Contains(strings.Split(s.AllowedGroups, ","), user.Group) {
		return user, ErrGroup
	}
	return user, nil
}

var multiCounts = [...]int{3, 5, 10}

func ValidCount(count int) bool {
	return count == 1 || slices.Contains(multiCounts[:], count)
}

type DrawRequest struct {
	Key         string `json:"request_key"`
	Version     int    `json:"version"`
	Count       int    `json:"count"`
	ExpectBonus bool   `json:"expect_bonus"`
}

// Check the worst possible outcome before rolling. Never reroll or truncate a prize.
type drawLimits struct {
	largest             int
	stock               int64
	budget, cap, wallet int
	bonusRemaining      int
}

func limitsFor(tx *gorm.DB, s Settings, a Account, pool Pool, user HostUser, now time.Time, multi bool) (drawLimits, error) {
	limits := drawLimits{
		stock:  maxChances,
		budget: common.MaxWalletQuota - pool.TotalQuota,
		cap:    common.MaxWalletQuota - a.TotalQuota,
		wallet: common.MaxWalletQuota - user.Quota,
	}
	if s.TotalBudgetQuota > 0 {
		limits.budget = min(limits.budget, s.TotalBudgetQuota-pool.TotalQuota)
	}
	if s.DailyBudgetQuota > 0 {
		limits.budget = min(limits.budget, s.DailyBudgetQuota-pool.DailyQuota)
	}
	if s.UserCapQuota > 0 {
		limits.cap = min(limits.cap, s.UserCapQuota-a.TotalQuota)
	}
	for _, prize := range s.Prizes {
		if prize.Weight == 0 {
			continue
		}
		limits.largest = max(limits.largest, prize.Quota)
		if prize.Stock > 0 {
			var stock Stock
			if err := tx.Where("prize_id = ?", prize.ID).Take(&stock).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
				return limits, err
			}
			limits.stock = min(limits.stock, prize.Stock-stock.Awarded)
		}
	}
	if multi && s.Multi.Enabled && s.Multi.BonusEnabled {
		// The settings lock serializes these reads with every award. Local midnight
		// and the next calendar day also cover time zones with DST transitions.
		location, err := time.LoadLocation(s.Timezone)
		if err != nil {
			return limits, err
		}
		local := now.In(location)
		start := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, location)
		var used struct{ Site, Personal int }
		err = tx.Model(&Record{}).Select("COALESCE(SUM(bonus_quota),0) AS site, COALESCE(SUM(CASE WHEN user_id = ? THEN bonus_quota ELSE 0 END),0) AS personal", user.ID).
			Where("created_at >= ? AND created_at < ? AND bonus_quota > 0", start.Unix(), start.AddDate(0, 0, 1).Unix()).Scan(&used).Error
		if err != nil {
			return limits, err
		}
		limits.bonusRemaining = min(s.Multi.SiteDailyQuota-used.Site, s.Multi.UserDailyQuota-used.Personal)
	}
	return limits, nil
}

func (limits drawLimits) check(a Account, count int) error {
	if a.RemainingChances == 0 {
		return ErrAttempts
	}
	if a.RemainingChances < int64(count) {
		return ErrInsufficient
	}
	if a.SpentChances > maxChances-int64(count) {
		return ErrUnavailable
	}
	if limits.stock < int64(count) {
		return ErrStock
	}
	if limits.largest > limits.budget/count {
		return ErrBudget
	}
	if limits.largest > limits.cap/count {
		return ErrCap
	}
	if limits.largest > limits.wallet/count {
		return ErrWallet
	}
	return nil
}

func (limits drawLimits) option(multi *MultiSettings, tier MultiTier) DrawOption {
	option := DrawOption{Count: tier.Count}
	if limits.largest > 0 && multi.BonusEnabled && tier.Weight > 0 {
		remaining := min(limits.budget, limits.cap, limits.wallet) - limits.largest*tier.Count
		if tier.BonusQuota <= min(limits.bonusRemaining, remaining) {
			option.BonusQuota = tier.BonusQuota
		} else {
			option.BonusLimited = true
		}
	}
	return option
}

func Dashboard(db *gorm.DB, userID int, now time.Time) (DashboardData, error) {
	var data DashboardData
	if userID <= 0 || now.Unix() < 0 {
		return data, ErrInvalid
	}
	if err := SyncSpend(db, userID, now.Unix()); err != nil {
		return data, err
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		s, err := GetSettings(tx)
		if err != nil {
			return err
		}
		a, pool, err := readState(tx, userID, s, now)
		if err != nil {
			return err
		}
		user, eligibilityErr := eligibility(tx, userID, s, now, a, false)
		data.Rules, data.Account = s, a
		units := a.EarnedUnits
		if units == "" {
			units = "0"
		}
		earned, ok := new(big.Rat).SetString(units)
		if !ok {
			return ErrUnavailable
		}
		whole := new(big.Int).Quo(earned.Num(), earned.Denom())
		fraction := new(big.Rat).Sub(earned, new(big.Rat).SetInt(whole))
		threshold, _ := new(big.Rat).SetString(s.ThresholdAmount)
		progress := new(big.Rat).Mul(fraction, threshold)
		data.QualifiedAmount = displayAmount(progress)
		data.RemainingAmount = displayAmount(new(big.Rat).Sub(threshold, progress))
		if s.RechargeMode == "spend" {
			if err := data.spendProgress(tx, userID, fraction, threshold); err != nil {
				return err
			}
		}
		data.RemainingAttempts = int(a.RemainingChances)
		data.VerificationRequired = s.RequireTurnstile || common.TurnstileCheckEnabled
		var limits drawLimits
		if eligibilityErr == nil {
			limits, err = limitsFor(tx, s, a, pool, user, now, true)
			if err != nil {
				return err
			}
			eligibilityErr = limits.check(a, 1)
		}
		if eligibilityErr == nil && data.VerificationRequired && (!common.TurnstileCheckEnabled || common.TurnstileSiteKey == "" || common.TurnstileSecretKey == "") {
			eligibilityErr = ErrVerifyConfig
		}
		if eligibilityErr != nil {
			if !IsPolicyError(eligibilityErr) {
				return eligibilityErr
			}
			var message *common.Message
			if errors.As(eligibilityErr, &message) {
				data.Reason = message.Key
			}
		}
		data.Drawable = data.Reason == ""
		if !s.Enabled || !s.Multi.Enabled {
			return nil
		}
		for _, tier := range s.Multi.Tiers {
			if !tier.Enabled {
				continue
			}
			option := limits.option(s.Multi, tier)
			option.Reason = data.Reason
			var message *common.Message
			if data.Drawable && errors.As(limits.check(a, tier.Count), &message) {
				option.Reason = message.Key
			}
			data.Options = append(data.Options, option)
		}
		return nil
	})
	return data, err
}

func Draw(db *gorm.DB, userID int, key string, version int, now time.Time, verified bool) (*Result, error) {
	return DrawBatch(db, userID, DrawRequest{Key: key, Version: version, Count: 1}, now, verified)
}

func DrawBatch(db *gorm.DB, userID int, req DrawRequest, now time.Time, verified bool) (*Result, error) {
	if userID <= 0 || !ValidCount(req.Count) || !requestPattern.MatchString(req.Key) || now.Unix() < 0 {
		return nil, ErrInvalid
	}
	// Commit refund reviews even when the following draw is rejected.
	if err := SyncSpend(db, userID, now.Unix()); err != nil {
		if previous, lookupErr := ResultFor(db, userID, req.Key); lookupErr == nil && previous != nil && previous.Record.DrawCount == req.Count {
			return previous, nil
		}
		return nil, err
	}
	var result *Result
	err := db.Transaction(func(tx *gorm.DB) error {
		// Payment/refund transactions acquire this same lock. Always acquire it
		// before the lottery singleton; no lottery path locks a payment order.
		if _, err := payments.LockSettings(tx); err != nil {
			return err
		}
		s, err := lockSettings(tx)
		if err != nil {
			return err
		}
		result, err = ResultFor(tx, userID, req.Key)
		if result != nil && result.Record.DrawCount != req.Count {
			return ErrInvalid
		}
		if err != nil || result != nil {
			return err
		}
		if s.Version != req.Version {
			return ErrConflict
		}
		if s.RequireTurnstile || common.TurnstileCheckEnabled {
			if !common.TurnstileCheckEnabled || common.TurnstileSiteKey == "" || common.TurnstileSecretKey == "" {
				return ErrVerifyConfig
			}
			if !verified {
				return ErrVerify
			}
		}
		a, pool, err := readState(tx, userID, s, now)
		if err != nil {
			return err
		}
		user, err := eligibility(tx, userID, s, now, a, true)
		if err != nil {
			return err
		}
		var tier MultiTier
		if req.Count > 1 {
			tier = s.Multi.Tiers[slices.Index(multiCounts[:], req.Count)]
			if !s.Multi.Enabled || !tier.Enabled {
				return ErrInvalid
			}
		}
		limits, err := limitsFor(tx, s, a, pool, user, now, req.Count > 1)
		if err != nil {
			return err
		}
		if err := limits.check(a, req.Count); err != nil {
			return err
		}
		option := limits.option(s.Multi, tier)
		if req.ExpectBonus && option.BonusQuota == 0 {
			return ErrBonusChanged
		}
		snapshot, err := common.Marshal(s)
		if err != nil {
			return err
		}
		record := Record{
			UserID: userID, RequestKey: req.Key, DrawCount: req.Count,
			CreatedAt: now.Unix(), SettingsVersion: s.Version, Snapshot: string(snapshot),
			BonusEligible: option.BonusQuota > 0,
		}
		awarded := make(map[string]int)
		for range req.Count {
			number, err := rand.Int(rand.Reader, big.NewInt(ProbabilityTotal))
			if err != nil {
				return err
			}
			prize, err := SelectPrize(s.Prizes, int(number.Int64()))
			if err != nil {
				return err
			}
			// The wheel lands on the last prize. Keep the exact order for replay.
			record.PrizeID, record.PrizeName = prize.ID, prize.Name
			record.QuotaAwarded += prize.Quota
			if req.Count > 1 {
				record.Items = append(record.Items, Award{ID: prize.ID, Name: prize.Name, Quota: prize.Quota})
			}
			awarded[prize.ID]++
		}
		if record.BonusEligible {
			number, err := rand.Int(rand.Reader, big.NewInt(ProbabilityTotal))
			if err != nil {
				return err
			}
			if number.Int64() < int64(tier.Weight) {
				record.BonusQuota = option.BonusQuota
				record.QuotaAwarded += option.BonusQuota
			}
		}
		if err := tx.Create(&record).Error; err != nil {
			return err
		}
		credit := tx.Model(&HostUser{}).Where("id = ? AND status = ? AND quota <= ?", userID, common.UserStatusEnabled, common.MaxWalletQuota-record.QuotaAwarded).UpdateColumn("quota", gorm.Expr("quota + ?", record.QuotaAwarded))
		if credit.Error != nil {
			return credit.Error
		}
		if credit.RowsAffected != 1 {
			return ErrWallet
		}
		for id, count := range awarded {
			stock := Stock{PrizeID: id, Awarded: int64(count)}
			upsert := clause.OnConflict{
				Columns: []clause.Column{{Name: "prize_id"}},
				DoUpdates: clause.Assignments(map[string]any{
					"awarded": gorm.Expr(stock.TableName()+".awarded + ?", count),
				}),
			}
			if err := tx.Clauses(upsert).Create(&stock).Error; err != nil {
				return err
			}
		}
		a.SpentChances += int64(req.Count)
		a.TotalDraws += int64(req.Count)
		a.TotalQuota += record.QuotaAwarded
		pool.DailyQuota += record.QuotaAwarded
		pool.TotalQuota += record.QuotaAwarded
		pool.TotalDraws += int64(req.Count)
		if err := tx.Save(&a).Error; err != nil {
			return err
		}
		if err := tx.Save(&pool).Error; err != nil {
			return err
		}
		result = &Result{Record: record, Prizes: s.Prizes}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

// SelectPrize maps the cryptographic draw to the exact published integer weights.
func SelectPrize(prizes []Prize, number int) (Prize, error) {
	if number < 0 || number >= ProbabilityTotal {
		return Prize{}, ErrInvalid
	}
	for _, prize := range prizes {
		if number < prize.Weight {
			return prize, nil
		}
		number -= prize.Weight
	}
	return Prize{}, ErrInvalid
}

func UpdateAccount(db *gorm.DB, userID, actor int, state, reason string) (Account, error) {
	var account Account
	reason = strings.TrimSpace(reason)
	if userID < 1 || actor < 1 || (state != "active" && state != "paused") || len([]rune(reason)) < 3 || len([]rune(reason)) > 500 {
		return account, ErrInvalid
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		if _, err := lockSettings(tx); err != nil {
			return err
		}
		account = Account{UserID: userID, State: "active"}
		if err := tx.Where("user_id = ?", userID).Take(&account).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		var user HostUser
		if err := tx.Where("id = ?", userID).Take(&user).Error; errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrAccount
		} else if err != nil {
			return err
		}
		balance, err := ChanceBalance(account)
		if err != nil {
			return err
		}
		if state == "active" && balance < 0 {
			return ErrAttempts
		}
		account.RemainingChances = max(0, balance)
		account.State, account.Reason, account.UpdatedBy, account.UpdatedAt = state, reason, actor, time.Now().Unix()
		if err := tx.Save(&account).Error; err != nil {
			return err
		}
		detail, err := common.Marshal(account)
		if err != nil {
			return err
		}
		return tx.Create(&Audit{ActorID: actor, UserID: userID, Action: "account_" + state, Detail: string(detail), CreatedAt: time.Now().Unix()}).Error
	})
	return account, err
}
