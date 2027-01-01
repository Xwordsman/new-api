package policy

import (
	"github.com/QuantumNous/new-api/extensions/registrationrisk/guard"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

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
		if grant.State == "active" && grant.ExpiresAt <= now {
			grant.State = "expired"
		}
		data = gin.H{
			"aff": profile.AffCode, "invited": invited, "qualified": qualified,
			"todayInvites": todayInvites,
			"daily":        daily > 0, "tickets": tickets, "clock": c.Clock, "now": now,
			"canClaim": canClaim && grant.UserID == 0, "newcomer": m.JoinedAt > 0,
			"claimed": grant.UserID > 0, "remaining": grant.Remaining,
			"expires": grant.ExpiresAt, "trialState": grant.State,
		}
		return nil
	})
	return data, err
}
