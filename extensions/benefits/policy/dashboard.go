package policy

import (
	"github.com/QuantumNous/new-api/extensions/registrationrisk/guard"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// Expiration is effective on the campaign clock, even before the sweep runs.
// Unclaimed referral awards never entered the user's coupon wallet.
func couponHistory(db *gorm.DB, user int, clock int64) *gorm.DB {
	return db.Model(&Ticket{}).Where("owner = ? AND claimed_at > 0", user).
		Where("state IN ? OR (state = ? AND deadline <= ?) OR (state = ? AND ends <= ?)",
			[]string{"expired", "used", "revoked"}, "ready", clock, "active", clock)
}

type PastCoupon struct {
	ID         int     `json:"id"`
	Kind       string  `json:"kind"`
	Hours      int     `json:"hours"`
	Ratio      float64 `json:"ratio"`
	State      string  `json:"state"`
	ClaimedAt  int64   `json:"claimedAt"`
	LimitQuota int     `json:"limit"`
	Used       int64   `json:"used"`
}

func History(db *gorm.DB, user int, now int64, expiredOnly bool, before int) ([]PastCoupon, error) {
	c, err := Read(db, now, false)
	if err != nil {
		return nil, err
	}
	if !c.Enabled {
		return nil, ErrUnavailable
	}
	query := couponHistory(db, user, c.Clock)
	if expiredOnly {
		query = query.Where("state NOT IN ?", []string{"used", "revoked"})
	}
	if before > 0 {
		query = query.Where("id < ?", before)
	}
	var items []PastCoupon
	if err := query.Order("id DESC").Limit(24).Find(&items).Error; err != nil {
		return nil, err
	}
	for i := range items {
		if items[i].State == "ready" || items[i].State == "active" {
			items[i].State = "expired"
		}
	}
	return items, nil
}

func Dashboard(db *gorm.DB, user int, now int64) (gin.H, error) {
	data := gin.H{}
	err := db.Transaction(func(tx *gorm.DB) error {
		c, err := Read(tx, now, false)
		if err != nil {
			return err
		}
		if !c.Enabled {
			return ErrUnavailable
		}
		var profile struct{ AffCode string }
		if err := tx.Table("users").Select("aff_code").Where("id = ? AND deleted_at IS NULL", user).Take(&profile).Error; err != nil {
			return err
		}
		var m Member
		if err := tx.Where("user_id = ?", user).Limit(1).Find(&m).Error; err != nil {
			return err
		}
		var grant guard.Grant
		if err := tx.Where("user_id = ? AND source IN ?", user, []string{guard.ManualTrial, guard.ManualStandardTrial}).Limit(1).Find(&grant).Error; err != nil {
			return err
		}
		canClaim, err := trialEligible(tx, c, m)
		if err != nil {
			return err
		}
		var invited, qualified, daily int64
		if err := tx.Model(&Member{}).Where("inviter_id = ?", user).Count(&invited).Error; err != nil {
			return err
		}
		if err := tx.Model(&Ticket{}).Where("owner = ? AND kind = ?", user, "invite").Count(&qualified).Error; err != nil {
			return err
		}
		// Today's progress includes coupons that have already left the wallet.
		var todayInvites []struct {
			Hours int     `json:"hours"`
			Ratio float64 `json:"ratio"`
			State string  `json:"state"`
		}
		if err := tx.Model(&Ticket{}).Select("hours", "ratio", "state").
			Where("owner = ? AND kind = ? AND issued_at >= ?", user, "invite", day(now)).
			Order("id").Find(&todayInvites).Error; err != nil {
			return err
		}
		if err := tx.Model(&Ticket{}).Where("owner = ? AND kind = ? AND issued_at >= ?", user, "daily", day(now)).Count(&daily).Error; err != nil {
			return err
		}
		var tickets []Ticket
		err = tx.Where("owner = ? AND ((state IN ? AND deadline > ?) OR (state = ? AND ends > ?))",
			user, []string{"reserved", "ready"}, c.Clock, "active", c.Clock).Order("starts,id").Find(&tickets).Error
		if err != nil {
			return err
		}
		if err := c.resolveTickets(tx, tickets); err != nil {
			return err
		}
		var totals []struct {
			State string
			Total int64
		}
		if err := couponHistory(tx, user, c.Clock).Select("state, COUNT(*) AS total").Group("state").Find(&totals).Error; err != nil {
			return err
		}
		var expired, history int64
		for _, row := range totals {
			history += row.Total
			if row.State != "used" && row.State != "revoked" {
				expired += row.Total
			}
		}
		if grant.State == "active" && grant.ExpiresAt <= now {
			grant.State = "expired"
		}
		data = gin.H{
			"aff": profile.AffCode, "invited": invited, "qualified": qualified,
			"todayInvites": todayInvites,
			"expiredCount": expired, "historyCount": history,
			"daily": daily > 0, "tickets": tickets, "clock": c.Clock, "now": now,
			"canClaim": canClaim && grant.UserID == 0, "newcomer": m.JoinedAt > 0,
			"claimed": grant.UserID > 0, "remaining": grant.Remaining,
			"expires": grant.ExpiresAt, "trialState": grant.State,
		}
		return nil
	})
	return data, err
}
