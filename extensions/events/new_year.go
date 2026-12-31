package events

import (
	"crypto/rand"
	"errors"
	"math/big"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/events/newyear"
	"github.com/QuantumNous/new-api/extensions/oauthreward/policy"
	"github.com/QuantumNous/new-api/extensions/referral/ledger"
	"github.com/QuantumNous/new-api/extensions/registrationrisk/guard"
	"github.com/QuantumNous/new-api/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func newYearEvent() *Event {
	e := &Event{
		NewYear: true, Slug: newyear.Slug, State: "published",
		StartsAt: newyear.Start, EndsAt: newyear.End, Countdown: true,
		Title: "New Year 2027", NavLabel: "New Year", Icon: "gift",
		Color: "#bc1819", Image: "/images/moto-new-year-2027.webp",
		Recommended: 100, Groups: []string{},
	}
	for _, amount := range []int{10, 50, 100, 200, 500, 1000} {
		e.Tiers = append(e.Tiers, Tier{Amount: amount, Bonus: float64(amount) / 20})
	}
	return e
}

const (
	signupGift = "new_year_2027_signup"
	firstGift  = "new_year_2027_first"
	packetGift = "new_year_2027_packet"
	maxPairs   = 100
	maxInvites = 10
)

// Each credit has an immutable receipt in the referral audit ledger. The
// signup receipt allocates the pair's public slot, even for a zero top-up.
type receipt struct {
	InviterID  int `json:"inviter_id"`
	Slot       int `json:"slot"`
	Quota      int `json:"quota"`
	PrizeCents int `json:"prize_cents,omitempty"`
}

type pair struct {
	newyear.Invitation
	userID int
	slot   int
	first  bool
	prize  int
}

type awards struct {
	pairs     map[int]*pair
	invited   map[int]int
	remaining map[int]int // cents per person -> unopened packets
}

func readAwards(db *gorm.DB) (awards, error) {
	a := awards{
		pairs: make(map[int]*pair), invited: make(map[int]int),
		remaining: map[int]int{50: 50, 100: 40, 200: 8, 500: 1, 1000: 1},
	}
	var rows []ledger.Audit
	if err := db.Where("action IN ?", []string{signupGift, firstGift, packetGift}).Order("id").Find(&rows).Error; err != nil {
		return a, err
	}
	for _, row := range rows {
		var r receipt
		if err := common.UnmarshalJsonStr(row.Detail, &r); err != nil {
			return a, err
		}
		p := a.pairs[row.UserID]
		if row.Action == signupGift {
			if p != nil || r.Slot != len(a.pairs)+1 || r.Slot > maxPairs {
				return a, errInvalid
			}
			a.pairs[row.UserID] = &pair{Invitation: newyear.Invitation{InviterID: r.InviterID}, userID: row.UserID, slot: r.Slot}
			a.invited[r.InviterID]++
			continue
		}
		if p == nil || p.slot != r.Slot || p.InviterID != r.InviterID {
			return a, errInvalid
		}
		if row.Action == firstGift {
			p.first = true
			continue
		}
		if p.prize != 0 || a.remaining[r.PrizeCents] <= 0 {
			return a, errInvalid
		}
		p.prize = r.PrizeCents
		a.remaining[p.prize]--
	}
	return a, nil
}

func (a awards) draw() (int, error) {
	total := 0
	for _, count := range a.remaining {
		total += count
	}
	if total <= 0 {
		return 0, errInvalid
	}
	n, err := rand.Int(rand.Reader, big.NewInt(int64(total)))
	if err != nil {
		return 0, err
	}
	index := int(n.Int64())
	for cents, count := range a.remaining {
		if index < count {
			return cents, nil
		}
		index -= count
	}
	return 0, errInvalid
}

type dailyUsage struct {
	Tokens int64   `json:"tokens"`
	Spent  float64 `json:"spent"`
	Met    bool    `json:"met"`
	quota  int64
}

type challenge struct {
	Days      [3]dailyUsage
	Completed int
	Ready     bool
}

// Dashboard buckets are hourly. Beijing midnight is a bucket boundary.
// Late flushes count by usage timestamp, never by settlement time.
func challenges(db *gorm.DB, ids []int, now int64) (map[int]*challenge, error) {
	result := make(map[int]*challenge, len(ids))
	if len(ids) == 0 {
		return result, nil
	}
	for _, id := range ids {
		result[id] = &challenge{}
	}
	var rows []struct {
		UserID                   int
		CreatedAt, Tokens, Spent int64
	}
	err := db.Model(&model.QuotaData{}).
		Select("user_id, created_at, SUM(token_used) AS tokens, SUM(quota) AS spent").
		Where("user_id IN ? AND created_at >= ? AND created_at < ?", ids, newyear.Start, min(newyear.End, now+1)).
		Where("quota > 0 AND token_used > 0").
		Group("user_id, created_at").Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		day := &result[row.UserID].Days[(row.CreatedAt-newyear.Start)/newyear.Day]
		day.Tokens += row.Tokens
		day.quota += row.Spent
	}
	for _, progress := range result {
		var total int64
		for i := range progress.Days {
			day := &progress.Days[i]
			total += day.quota
			day.Spent = float64(day.quota) / common.QuotaPerUnit
			day.Met = day.Tokens >= 1_000_000 && float64(day.quota) >= common.QuotaPerUnit/10
			if day.Met {
				progress.Completed++
			}
		}
		progress.Ready = progress.Completed == 3 && float64(total) >= 3*common.QuotaPerUnit
	}
	return result, nil
}

func signupDifference(tx *gorm.DB, p *pair) (int, error) {
	var grant guard.Grant
	if err := tx.Where("user_id = ?", p.userID).Limit(1).Find(&grant).Error; err != nil {
		return 0, err
	}
	var oauth policy.Reward
	if err := tx.Where("user_id = ?", p.userID).Limit(1).Find(&oauth).Error; err != nil {
		return 0, err
	}
	if oauth.UserID != 0 && oauth.State != "credited" || grant.UserID != 0 && grant.State != "active" {
		return 0, ledger.ErrUnavailable
	}
	target, err := common.QuotaFromFloatStrict(common.QuotaPerUnit / 2)
	return max(0, target-max(p.InitialQuota, grant.Total, oauth.Quota)), err
}

// Serialize draws and admissions across nodes on the settings row. SQLite
// rejects stale read transactions on upgrade. Both members and the scheduler
// share this path, including the final qualification and wallet checks.
func payGift(db *gorm.DB, p pair, action string, actor int, now int64) (int, error) {
	if actor != 0 && (action != packetGift || actor != p.userID && actor != p.InviterID || now >= newyear.End) {
		return 0, ledger.ErrUnavailable
	}
	var r receipt
	err := db.Transaction(func(tx *gorm.DB) error {
		var option model.Option
		if err := ledger.Lock(tx).Where(clause.Eq{Column: "key", Value: optionKey}).Take(&option).Error; err != nil {
			return err
		}
		var settings Settings
		if common.UnmarshalJsonStr(option.Value, &settings) != nil || !settings.NewYear || now < newyear.Start {
			return ledger.ErrUnavailable
		}
		a, err := readAwards(tx)
		if err != nil {
			return err
		}
		current := a.pairs[p.userID]
		r.InviterID = p.InviterID
		if action == signupGift {
			if current != nil || len(a.pairs) >= maxPairs || a.invited[p.InviterID] >= maxInvites {
				return nil
			}
			r.Slot = len(a.pairs) + 1
		} else {
			if current == nil || current.InviterID != p.InviterID || current.slot != p.slot {
				return ledger.ErrUnavailable
			}
			if action == packetGift && current.prize > 0 {
				r.PrizeCents = current.prize
				return nil
			}
			if action == firstGift && current.first {
				return nil
			}
			r.Slot = current.slot
		}
		var held int64
		if err := tx.Model(&guard.Account{}).Where("user_id IN ? AND state <> ?", []int{p.userID, p.InviterID}, "active").Count(&held).Error; err != nil {
			return err
		}
		if held != 0 {
			return ledger.ErrUnavailable
		}
		eligible, err := ledger.QualifyCampaign(tx, p.userID, p.InviterID)
		if err != nil || !eligible {
			return err
		}
		switch action {
		case signupGift:
			r.Quota, err = signupDifference(tx, &p)
		case firstGift, packetGift:
			usage, usageErr := challenges(tx, []int{p.userID}, now)
			if usageErr != nil {
				return usageErr
			}
			progress := usage[p.userID]
			if progress.Completed == 0 {
				return ledger.ErrUnavailable
			}
			if action == firstGift {
				r.Quota, err = common.QuotaFromFloatStrict(common.QuotaPerUnit / 5)
			} else {
				if !progress.Ready {
					return ledger.ErrUnavailable
				}
				r.PrizeCents, err = a.draw()
				if err == nil {
					r.Quota, err = common.QuotaFromFloatStrict(common.QuotaPerUnit * float64(r.PrizeCents) / 100)
				}
			}
		default:
			return errInvalid
		}
		if err != nil {
			return err
		}
		if r.Quota > 0 {
			if action != signupGift {
				if err := model.CreditReferralGift(tx, p.InviterID, r.Quota); err != nil {
					return err
				}
			}
			if err := model.CreditReferralGift(tx, p.userID, r.Quota); err != nil {
				return err
			}
		}
		return tx.Create(&ledger.Audit{
			UserID: p.userID, ActorID: actor, Action: action,
			Detail: common.GetJsonString(r), CreatedAt: now,
		}).Error
	})
	if err != nil {
		return 0, err
	}
	if r.Quota > 0 {
		model.SyncReferralWalletCache(p.userID, r.Quota)
		if action != signupGift {
			model.SyncReferralWalletCache(p.InviterID, r.Quota)
		}
	}
	return r.PrizeCents, nil
}

func settleNewYear(db *gorm.DB, now int64) error {
	s, _, err := readSettings(db)
	if err != nil || !s.NewYear || now < newyear.Start {
		return err
	}
	a, err := readAwards(db)
	if err != nil {
		return err
	}
	var failures error
	if len(a.pairs) < maxPairs {
		var invited []ledger.Audit
		if err := db.Where("action = ? AND created_at >= ? AND created_at < ?", newyear.Enrollment, newyear.Start, min(now+1, newyear.End)).
			Order("created_at, id").Find(&invited).Error; err != nil {
			return err
		}
		for _, row := range invited {
			if a.pairs[row.UserID] != nil {
				continue
			}
			p := pair{userID: row.UserID}
			if err := common.UnmarshalJsonStr(row.Detail, &p.Invitation); err != nil {
				return err
			}
			if a.invited[p.InviterID] >= maxInvites {
				continue
			}
			if _, err := payGift(db, p, signupGift, 0, now); err != nil && !errors.Is(err, ledger.ErrUnavailable) {
				failures = errors.Join(failures, err)
			}
		}
		a, err = readAwards(db)
		if err != nil {
			return err
		}
	}
	ids := make([]int, 0, len(a.pairs))
	for id, p := range a.pairs {
		if !p.first || now >= newyear.End && p.prize == 0 {
			ids = append(ids, id)
		}
	}
	usage, err := challenges(db, ids, now)
	if err != nil {
		return err
	}
	for _, id := range ids {
		p := a.pairs[id]
		if usage[id].Completed > 0 && !p.first {
			if _, err := payGift(db, *p, firstGift, 0, now); err != nil && !errors.Is(err, ledger.ErrUnavailable) {
				failures = errors.Join(failures, err)
			}
		}
		if now >= newyear.End && usage[id].Ready && p.prize == 0 {
			if _, err := payGift(db, *p, packetGift, 0, now); err != nil && !errors.Is(err, ledger.ErrUnavailable) {
				failures = errors.Join(failures, err)
			}
		}
	}
	return failures
}
