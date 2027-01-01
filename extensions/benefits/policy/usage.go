package policy

import (
	"slices"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/extensions/referral/ledger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type Usage struct {
	RequestID string `gorm:"primaryKey;size:64"`
	UserID    int    `gorm:"index:idx_benefit_usage"`
	Started   int64  `gorm:"index:idx_benefit_usage;index"`
	TicketID  int    `gorm:"index"`
	Reserved  int
	Original  int
	Charged   int
	State     string `gorm:"size:16"`
}

func (Usage) TableName() string { return "extension_benefit_usage" }

// Request holds the same immutable coupon throughout channel retries.
type Request struct {
	Ticket  Ticket
	id      string
	pending *Usage
}

const ContextKey = "extensions.benefits.request"

func Current(ctx *gin.Context) *Request {
	if ctx == nil {
		return nil
	}
	v, _ := ctx.Get(ContextKey)
	r, _ := v.(*Request)
	return r
}

func activeQueue(tx *gorm.DB, user int, clock int64) ([]Ticket, error) {
	var tickets []Ticket
	if err := tx.Where("owner = ? AND state = ? AND ends > ? AND used < limit_quota", user, "active", clock).Order("starts,id").Find(&tickets).Error; err != nil {
		return nil, err
	}
	return tickets, nil
}

// Move subsequent coupons forward by the unused portion of this coupon. A
// refunded coupon may still be queued, in which case its full duration moves.
func (t *Ticket) closeEarly(tx *gorm.DB, clock int64, state string) error {
	if t.State == "active" && t.Ends > clock {
		end := max(clock, t.Starts)
		delta := t.Ends - end
		if err := tx.Model(&Ticket{}).Where("owner = ? AND state = ? AND starts >= ?", t.Owner, "active", t.Ends).
			Updates(map[string]any{"starts": gorm.Expr("starts - ?", delta), "ends": gorm.Expr("ends - ?", delta)}).Error; err != nil {
			return err
		}
		t.Ends = end
	}
	t.State = state
	return tx.Save(t).Error
}

func RevokeRefunds(db *gorm.DB, clock int64) error {
	refunds := db.Model(&ledger.Reward{}).Select("id").Where("refunded_quota > 0")
	var tickets []Ticket
	if err := db.Select("id", "owner").Where("state IN ? AND payment_id IN (?)", []string{"reserved", "ready", "active"}, refunds).Find(&tickets).Error; err != nil {
		return err
	}
	for _, ticket := range tickets {
		if err := db.Transaction(func(tx *gorm.DB) error {
			if err := lockMember(tx, ticket.Owner); err != nil {
				return err
			}
			var current Ticket
			if err := tx.First(&current, ticket.ID).Error; err != nil {
				return err
			}
			if current.State == "reserved" || current.State == "ready" || current.State == "active" {
				return current.closeEarly(tx, clock, "revoked")
			}
			return nil
		}); err != nil {
			return err
		}
	}
	return nil
}

// Coupon duration and price are fixed at issue. Routing follows the current
// campaign, including coupons issued before a channel or group change.
func (c Campaign) resolveTickets(tx *gorm.DB, tickets []Ticket) error {
	if len(tickets) == 0 || c.legacy != nil {
		return nil
	}
	models, err := c.groupModels(tx)
	if err != nil {
		return err
	}
	for i := range tickets {
		tickets[i].Pool = c.Group
		tickets[i].Route = Prefix + c.Group
		tickets[i].Models = models
	}
	return nil
}

func (t Ticket) AllowsModel(name string) bool {
	return slices.Contains(t.Models, name) || slices.Contains(t.Models, ratio_setting.RoutingMatchModelName(name))
}

func active(tx *gorm.DB, c Campaign, user int) (Ticket, error) {
	if !c.Enabled || c.Paused || user <= 0 {
		return Ticket{}, ErrUnavailable
	}
	ok, err := eligible(tx, user, false)
	if err != nil {
		return Ticket{}, err
	}
	if !ok {
		return Ticket{}, ErrUnavailable
	}
	queue, err := activeQueue(tx, user, c.Clock)
	if err != nil {
		return Ticket{}, err
	}
	if len(queue) == 0 || queue[0].Starts > c.Clock {
		return Ticket{}, ErrUnavailable
	}
	if err := c.resolveTickets(tx, queue[:1]); err != nil {
		return Ticket{}, err
	}
	t := queue[0]
	if len(t.Models) == 0 {
		return Ticket{}, ErrUnavailable
	}
	ok, err = t.valid(tx)
	if err != nil {
		return Ticket{}, err
	}
	if !ok {
		return Ticket{}, ErrUnavailable
	}
	return t, nil
}

func Active(db *gorm.DB, user int, now int64) (Ticket, error) {
	var t Ticket
	err := db.Transaction(func(tx *gorm.DB) error {
		c, err := Read(tx, now, false)
		if err != nil {
			return err
		}
		t, err = active(tx, c, user)
		return err
	})
	return t, err
}

func Permitted(db *gorm.DB, user int, group string) bool {
	if !strings.HasPrefix(group, Prefix) {
		exclusive, err := ExclusiveGroup(db)
		if err != nil || exclusive == "" {
			return err == nil
		}
		if group == "" {
			var account model.User
			if err := db.Select("group").Take(&account, user).Error; err != nil {
				return false
			}
			group = account.Group
		}
		return group != exclusive
	}
	t, err := Active(db, user, time.Now().Unix())
	return err == nil && t.Route == group
}

// Reserve serializes admissions across keys and instances for one account.
// A request finishing above its estimate closes the coupon for subsequent calls.
func (r *Request) Reserve(db *gorm.DB, id, model string, estimate int, now int64) error {
	if id == "" || len(id) > 64 || estimate <= 0 || !r.Ticket.AllowsModel(model) {
		return ErrUnavailable
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		user := r.Ticket.Owner
		if err := lockMember(tx, user); err != nil {
			return err
		}
		c, err := Read(tx, now, false)
		if err != nil {
			return err
		}
		t, err := active(tx, c, user)
		if err != nil {
			return err
		}
		if t.ID != r.Ticket.ID || t.Pool != r.Ticket.Pool || t.Route != r.Ticket.Route || !t.AllowsModel(model) {
			return ErrUnavailable
		}
		var stats struct{ Inflight, Recent, Daily, Held int64 }
		err = tx.Model(&Usage{}).Where("user_id = ? AND ticket_id > 0 AND started >= ?", user, min(day(now), now-3600)).
			Select(`COALESCE(SUM(CASE WHEN state = 'reserved' AND started > ? THEN 1 ELSE 0 END),0) AS inflight,
 COALESCE(SUM(CASE WHEN started > ? THEN 1 ELSE 0 END),0) AS recent,
 COALESCE(SUM(CASE WHEN started >= ? THEN original ELSE 0 END),0) +
 COALESCE(SUM(CASE WHEN started >= ? THEN reserved ELSE 0 END),0) AS daily,
 COALESCE(SUM(CASE WHEN ticket_id = ? AND started > ? THEN reserved ELSE 0 END),0) AS held`,
				now-3600, now-60, day(now), max(day(now), now-3600), t.ID, now-3600).Scan(&stats).Error
		if err != nil {
			return err
		}
		if stats.Inflight >= int64(c.Concurrency) || stats.Recent >= int64(c.RPM) || stats.Daily+int64(estimate) > int64(quota(c.DailyCap)) || t.Used+stats.Held+int64(estimate) > int64(t.LimitQuota) {
			return ErrLimit
		}
		return tx.Create(&Usage{RequestID: id, UserID: user, TicketID: t.ID, Started: now, Reserved: estimate, State: "reserved"}).Error
	})
	if err == nil {
		r.id = id
	}
	return err
}

func (r *Request) Finish(db *gorm.DB, original, charged int, refund bool, now int64) error {
	if r.id == "" {
		return nil
	}
	if original < 0 || charged < 0 {
		return ErrInvalid
	}
	// After the billing session commits, even the deferred cleanup must retry
	// this charge instead of releasing the reservation on a transient DB error.
	if !refund && r.pending == nil {
		r.pending = &Usage{Original: original, Charged: charged}
	}
	state := "refunded"
	original, charged = 0, 0
	if r.pending != nil {
		state = "settled"
		original, charged = r.pending.Original, r.pending.Charged
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		if err := lockMember(tx, r.Ticket.Owner); err != nil {
			return err
		}
		result := tx.Model(&Usage{}).Where("request_id = ? AND user_id = ? AND ticket_id = ? AND state = ?", r.id, r.Ticket.Owner, r.Ticket.ID, "reserved").
			Updates(map[string]any{"state": state, "reserved": 0, "original": original, "charged": charged})
		if result.Error != nil || result.RowsAffected == 0 || r.pending == nil {
			return result.Error
		}
		var t Ticket
		if err := tx.First(&t, r.Ticket.ID).Error; err != nil {
			return err
		}
		t.Used += int64(original)
		if t.Used >= int64(t.LimitQuota) && t.State == "active" {
			c, err := Read(tx, now, false)
			if err != nil {
				return err
			}
			return t.closeEarly(tx, c.Clock, "used")
		}
		return tx.Model(&t).Update("used", t.Used).Error
	})
	if err == nil {
		r.id = ""
	}
	return err
}

// Count only positive ordinary settlements, never coupon usage. Promotional
// funding qualifies a first use, but only the wallet share advances paid spend.
func Ordinary(db *gorm.DB, id string, user, charged, wallet int, now int64) error {
	if charged <= 0 || id == "" || len(id) > 64 || user <= 0 {
		return nil
	}
	var m Member
	result := db.Where("user_id = ? AND inviter_id > 0 AND next_review > 0", user).Limit(1).Find(&m)
	if result.Error != nil || result.RowsAffected == 0 {
		return result.Error
	}
	c, err := Read(db, now, false)
	if err != nil || !c.Enabled || c.Paused || !c.Issuing {
		return err
	}
	trackSpend := c.Rules["spend"].Enabled && m.Paid < int64(quota(c.Spend)) && wallet > 0
	trackRetention := m.LastUse < m.JoinedAt+7*86400 && now >= m.JoinedAt+7*86400
	if m.FirstUse > 0 && !trackSpend && !trackRetention {
		return nil
	}
	return db.Transaction(func(tx *gorm.DB) error {
		result := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&Usage{RequestID: id, UserID: user, Started: now, Charged: charged, State: "ordinary"})
		if result.Error != nil || result.RowsAffected == 0 {
			return result.Error
		}
		paid := max(0, min(wallet, charged))
		changes := map[string]any{
			"first_use": gorm.Expr("CASE WHEN first_use = 0 THEN ? ELSE first_use END", now),
			"last_use":  now,
			"paid":      gorm.Expr("paid + ?", paid),
		}
		if m.FirstUse == 0 {
			changes["next_review"] = now
		} else if trackSpend {
			changes["next_review"] = gorm.Expr("CASE WHEN paid + ? >= ? THEN ? ELSE next_review END", paid, quota(c.Spend), now)
		}
		return tx.Model(&m).Where("next_review > 0").Updates(changes).Error
	})
}
