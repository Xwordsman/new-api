package policy

import (
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/referral/ledger"
	"github.com/QuantumNous/new-api/extensions/registrationrisk/guard"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// A signup enrollment is written only during the actual registration transaction.
// Members created later by check-in have JoinedAt=0, irrespective of account age.
type Member struct {
	UserID     int `gorm:"primaryKey;autoIncrement:false"`
	InviterID  int `gorm:"index"`
	JoinedAt   int64
	Unverified string `gorm:"size:64"`
	FirstUse   int64
	Paid       int64
	LastUse    int64
	NextReview int64 `gorm:"index"`
	Version    int64
}

func (Member) TableName() string { return "extension_benefit_members" }

type Ticket struct {
	ID         int      `json:"id"`
	Owner      int      `gorm:"index:idx_benefit_wallet" json:"-"`
	Kind       string   `gorm:"size:16" json:"kind"`
	Source     string   `gorm:"size:96;uniqueIndex" json:"-"`
	Friend     int      `gorm:"index" json:"-"`
	PaymentID  int      `gorm:"index" json:"-"`
	Version    int      `json:"-"`
	Hours      int      `json:"hours"`
	Ratio      float64  `json:"ratio"`
	LimitQuota int      `json:"limit"`
	Used       int64    `json:"used"`
	Route      string   `gorm:"size:64" json:"route"`
	Pool       string   `gorm:"size:128" json:"-"`
	Models     []string `gorm:"serializer:json;type:text" json:"models"`
	State      string   `gorm:"size:16;index:idx_benefit_wallet" json:"state"`
	IssuedAt   int64    `gorm:"index" json:"issuedAt"`
	ClaimedAt  int64    `json:"claimedAt"`
	Deadline   int64    `json:"deadline"`
	Starts     int64    `json:"starts"`
	Ends       int64    `json:"ends"`
}

func (Ticket) TableName() string { return "extension_benefit_tickets" }

func day(now int64) int64 { return (now+28800)/86400*86400 - 28800 }

func reserveDaily(tx *gorm.DB, key string, now int64, amount, limit int) error {
	row := guard.Counter{Key: key, ExpiresAt: day(now) + 86400}
	if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; err != nil {
		return err
	}
	result := tx.Model(&guard.Counter{}).Where(clause.Eq{Column: "key", Value: key}).
		Where("count <= ?", limit-amount).UpdateColumn("count", gorm.Expr("count + ?", amount))
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrLimit
	}
	return nil
}

func lockMember(tx *gorm.DB, user int) error {
	if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&Member{UserID: user}).Error; err != nil {
		return err
	}
	return tx.Model(&Member{}).Where("user_id = ?", user).UpdateColumn("version", gorm.Expr("version + 1")).Error
}

func eligible(tx *gorm.DB, user int, requireEmail bool) (bool, error) {
	var row struct {
		Email      string
		Status     int
		State      string
		Unverified string
	}
	result := tx.Table("users AS u").Select("u.email,u.status,a.state,m.unverified").
		Joins("LEFT JOIN extension_registration_accounts a ON a.user_id = u.id").
		Joins("LEFT JOIN extension_benefit_members m ON m.user_id = u.id").
		Where("u.id = ? AND u.deleted_at IS NULL", user).Scan(&row)
	if result.Error != nil {
		return false, result.Error
	}
	if row.Status != common.UserStatusEnabled || row.State != "" && row.State != "active" {
		return false, nil
	}
	if !requireEmail {
		return true, nil
	}
	if row.State != "active" || row.Email == "" {
		return false, nil
	}
	if row.Unverified == "" {
		return true, nil
	}
	salt, err := guard.Salt(tx)
	if err != nil {
		return false, err
	}
	return guard.Digest(salt, "email:"+strings.ToLower(strings.TrimSpace(row.Email))) != row.Unverified, nil
}

func trialEligible(tx *gorm.DB, c Campaign, member Member) (bool, error) {
	if !c.Trial || !c.Issuing || member.JoinedAt == 0 || member.InviterID == 0 && c.InvitedOnly {
		return false, nil
	}
	ok, err := eligible(tx, member.UserID, true)
	if !ok || err != nil {
		return false, err
	}
	if member.InviterID > 0 && c.InvitedOnly {
		return ledger.QualifyCampaign(tx, member.UserID, member.InviterID)
	}
	return true, nil
}

func newTicket(c Campaign, owner int, kind, source string, now int64) Ticket {
	rule := c.Rules[kind]
	ticket := Ticket{
		Owner: owner, Source: source, Kind: kind, Version: c.Version,
		Hours: rule.Hours, Ratio: rule.Ratio, LimitQuota: quota(rule.Cap),
		Pool:  c.Group,
		State: "reserved", IssuedAt: now, Deadline: c.Clock + int64(c.ClaimDays)*86400,
	}
	if c.legacy != nil {
		ticket.Route, ticket.Pool, ticket.Models = Prefix+c.legacy.name, c.legacy.Pool, c.legacy.Models
	}
	return ticket
}

func Claim(db *gorm.DB, user int, action string, id int, now int64) error {
	return db.Transaction(func(tx *gorm.DB) error {
		if err := lockMember(tx, user); err != nil {
			return err
		}
		c, err := Read(tx, now, false)
		if err != nil {
			return err
		}
		if !c.Enabled || c.Paused {
			return ErrUnavailable
		}
		ok, err := eligible(tx, user, false)
		if err != nil {
			return err
		}
		if !ok {
			return ErrUnavailable
		}
		switch action {
		case "trial":
			var m Member
			if err := tx.First(&m, user).Error; err != nil {
				return err
			}
			ok, err := trialEligible(tx, c, m)
			if err != nil {
				return err
			}
			if !ok {
				return ErrUnavailable
			}
			amount := quota(c.Amount)
			if err := reserveDaily(tx, fmt.Sprintf("benefits:trial:%d", day(now)), now, amount, quota(c.Budget)); err != nil {
				return err
			}
			source := guard.ManualStandardTrial
			if c.AllowTrial {
				source = guard.ManualTrial
			}
			grant := guard.Grant{UserID: user, Source: source, Total: amount, Remaining: amount, State: "active", CreatedAt: now, ExpiresAt: now + int64(c.Days)*86400}
			result := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&grant)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected == 0 {
				return ErrUnavailable
			}
			return nil
		case "daily":
			if !c.Issuing || !c.Rules["daily"].Enabled {
				return ErrUnavailable
			}
			ticket := newTicket(c, user, "daily", fmt.Sprintf("daily:%d:%d", user, day(now)), now)
			ticket.ClaimedAt = now
			ticket.State = "ready"
			result := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&ticket)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected == 0 {
				return ErrUnavailable
			}
			return nil
		case "claim", "activate":
			if id <= 0 {
				return ErrUnavailable
			}
			var ticket Ticket
			if err := tx.Where("id = ? AND owner = ?", id, user).Take(&ticket).Error; err != nil {
				return err
			}
			if ticket.Deadline <= c.Clock {
				return ErrUnavailable
			}
			ok, err := ticket.valid(tx)
			if err != nil {
				return err
			}
			if !ok {
				return ErrUnavailable
			}
			if action == "claim" {
				if ticket.State != "reserved" {
					return ErrUnavailable
				}
				return tx.Model(&ticket).Updates(map[string]any{"state": "ready", "claimed_at": now}).Error
			}
			if ticket.State != "ready" {
				return ErrUnavailable
			}
			if c.legacy == nil {
				models, err := c.groupModels(tx)
				if err != nil {
					return err
				}
				if len(models) == 0 {
					return ErrUnavailable
				}
			}
			queue, err := activeQueue(tx, user, c.Clock)
			if err != nil {
				return err
			}
			ticket.Starts = c.Clock
			if len(queue) > 0 {
				last := queue[len(queue)-1]
				if last.Ratio != ticket.Ratio || c.legacy != nil && (last.Route != ticket.Route || last.Pool != ticket.Pool) {
					return ErrConflict
				}
				ticket.Starts = last.Ends
			}
			ticket.Ends = ticket.Starts + int64(ticket.Hours)*3600
			ticket.State = "active"
			return tx.Save(&ticket).Error
		}
		return ErrInvalid
	})
}

func (t Ticket) valid(tx *gorm.DB) (bool, error) {
	if t.Friend == 0 {
		return true, nil
	}
	ok, err := eligible(tx, t.Friend, true)
	if err != nil || !ok {
		return false, err
	}
	ok, err = ledger.QualifyCampaign(tx, t.Friend, t.Owner)
	if !ok || err != nil || t.PaymentID == 0 {
		return ok, err
	}
	var count int64
	err = tx.Model(&ledger.Reward{}).Where("id = ? AND user_id = ? AND refunded_quota = 0 AND paid_quota > 0", t.PaymentID, t.Friend).Count(&count).Error
	return count == 1, err
}

func Review(db *gorm.DB, friend int, now int64) error {
	return db.Transaction(func(tx *gorm.DB) error {
		var m Member
		if err := ledger.Lock(tx).First(&m, friend).Error; err != nil {
			return err
		}
		if m.JoinedAt == 0 || m.InviterID == 0 || m.UserID == m.InviterID {
			return nil
		}
		c, err := Read(tx, now, false)
		if err != nil {
			return err
		}
		if !c.Enabled || c.Paused || !c.Issuing {
			return nil
		}
		var binding ledger.Binding
		if err := tx.Where("user_id = ? AND inviter_id = ?", friend, m.InviterID).Take(&binding).Error; err != nil {
			return err
		}
		// Ordinary settlement wakes a usage-only invitation. Check payment
		// and risk holds periodically until the binding expires.
		next := min(now+300, binding.ExpiresAt)
		if now >= binding.ExpiresAt || binding.Historical || binding.State == "ineligible" {
			next = 0
		} else if c.Qualification == "usage" && m.FirstUse == 0 {
			next = binding.ExpiresAt
		}
		if err := tx.Model(&m).Update("next_review", next).Error; err != nil || next == 0 || c.Qualification == "usage" && m.FirstUse == 0 {
			return err
		}
		ok, err := eligible(tx, friend, true)
		if err != nil || !ok {
			return err
		}
		ok, err = ledger.QualifyCampaign(tx, friend, m.InviterID)
		if err != nil || !ok {
			return err
		}
		var first ledger.Reward
		if c.Qualification != "usage" || c.Rules["payment"].Enabled {
			err = tx.Where("user_id = ? AND inviter_id = ? AND paid_at >= ? AND historical = ?", friend, m.InviterID, m.JoinedAt, false).Order("paid_at,id").Take(&first).Error
			if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
		}
		paid := first.PaidQuota > 0 && first.RefundedQuota == 0 && first.AvailableAt <= now
		used := m.FirstUse > 0
		if !paid && (c.Qualification == "payment" || !used) {
			return nil
		}
		var issued []string
		if err := tx.Model(&Ticket{}).Where("friend = ?", friend).Pluck("kind", &issued).Error; err != nil {
			return err
		}
		// With the base condition met, the only reason to keep polling is a
		// pending first payment. Reaching the spend threshold wakes us too.
		if !c.Rules["payment"].Enabled || paid || slices.Contains(issued, "payment") || first.RefundedQuota > 0 {
			if err := tx.Model(&m).Update("next_review", binding.ExpiresAt).Error; err != nil {
				return err
			}
		}
		for _, kind := range []string{"invite", "payment", "spend"} {
			if !c.Rules[kind].Enabled || slices.Contains(issued, kind) {
				continue
			}
			ticket := newTicket(c, m.InviterID, kind, fmt.Sprintf("%s:%d", kind, friend), now)
			ticket.Friend = friend
			if c.Qualification == "payment" || !used {
				ticket.PaymentID = first.ID
			}
			switch kind {
			case "payment":
				if !paid {
					continue
				}
				amount, err := decimal.NewFromString(first.Amount)
				if err != nil {
					return err
				}
				if first.Currency != "CNY" {
					settings, err := ledger.GetSettings(tx)
					if err != nil {
						return err
					}
					rate, err := decimal.NewFromString(settings.CNYPerUSD)
					if err != nil {
						return err
					}
					amount = decimal.NewFromInt(int64(first.PaidQuota)).Div(decimal.NewFromFloat(common.QuotaPerUnit)).Mul(rate)
				}
				if amount.LessThan(decimal.NewFromFloat(c.FirstPayment)) {
					continue
				}
				ticket.PaymentID = first.ID
			case "spend":
				if m.Paid < int64(quota(c.Spend)) {
					continue
				}
			case "invite":
				key := fmt.Sprintf("benefits:invites:%d:%d", m.InviterID, day(now))
				if err := reserveDaily(tx, key, now, 1, c.MaxInvites); err != nil {
					return err
				}
				// Our update holds this inviter's counter until commit. A failed grant
				// rolls back the position together with the budget reservation.
				var position guard.Counter
				if err := tx.Select("count").Where(clause.Eq{Column: "key", Value: key}).Take(&position).Error; err != nil {
					return err
				}
				switch position.Count {
				case 1:
					ticket.Hours = c.FirstInviteHours
				case 2:
					ticket.Hours = c.SecondInviteHours
				}
				if err := reserveDaily(tx, fmt.Sprintf("benefits:budget:%d", day(now)), now, ticket.LimitQuota, quota(c.InviteBudget)); err != nil {
					return err
				}
			}
			if err := tx.Create(&ticket).Error; err != nil {
				return err
			}
		}
		return nil
	})
}
