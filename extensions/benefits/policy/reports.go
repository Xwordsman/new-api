package policy

import (
	"slices"
	"strconv"
	"strings"

	"gorm.io/gorm"
)

type ReportFilter struct {
	Page     int    `form:"page,default=1" binding:"min=1,max=1000000"`
	Size     int    `form:"size,default=10" binding:"min=1,max=100"`
	Days     int    `form:"days" binding:"omitempty,oneof=1 7 30 90"`
	Kind     string `form:"kind" binding:"omitempty,oneof=daily invite payment spend"`
	State    string `form:"state" binding:"max=16"`
	User     string `form:"user" binding:"max=64"`
	TicketID int    `form:"ticket" binding:"min=0"`
}

func (f ReportFilter) coupons(db *gorm.DB) *gorm.DB {
	query := db.Table("extension_benefit_tickets AS t").Where("t.claimed_at > 0")
	if f.TicketID > 0 {
		query = query.Where("t.id = ?", f.TicketID)
	}
	if user := strings.TrimSpace(f.User); user != "" {
		if id, err := strconv.Atoi(user); err == nil && id > 0 {
			query = query.Where("t.owner = ?", id)
		} else {
			matches := db.Table("users").Select("id").Where("username = ? AND deleted_at IS NULL", user)
			query = query.Where("t.owner IN (?)", matches)
		}
	}
	if f.Kind != "" {
		query = query.Where("t.kind = ?", f.Kind)
	}
	return query
}

// Look up names only for the detail query. Keep historical totals and IDs
// intact if an account has since been deleted.
func (f ReportFilter) details(query *gorm.DB) *gorm.DB {
	return query.Joins("LEFT JOIN users AS u ON u.id = t.owner AND u.deleted_at IS NULL").
		Offset((f.Page - 1) * f.Size).Limit(f.Size)
}

type ClaimRow struct {
	PastCoupon
	Owner    int    `json:"owner"`
	Username string `json:"username"`
	Friend   int    `json:"friend"`
}

type ClaimReport struct {
	Total     int64      `json:"total"`
	Users     int64      `json:"users"`
	Activated int64      `json:"activated"`
	Consumed  int64      `json:"consumed"`
	Items     []ClaimRow `gorm:"-" json:"items"`
}

// The claim window uses wall time. Expiry and queue position must follow the
// campaign clock even during a pause or before the maintenance sweep runs.
func Claims(db *gorm.DB, f ReportFilter, now int64) (ClaimReport, error) {
	var report ClaimReport
	if !slices.Contains([]string{"", "ready", "queued", "active", "expired", "used", "revoked"}, f.State) {
		return report, ErrInvalid
	}
	c, err := Read(db, now, false)
	if err != nil {
		return report, err
	}
	state := gorm.Expr(`CASE
		WHEN t.state = 'ready' AND t.deadline <= ? THEN 'expired'
		WHEN t.state = 'active' AND t.ends <= ? THEN 'expired'
		WHEN t.state = 'active' AND t.starts > ? THEN 'queued'
		ELSE t.state END`, c.Clock, c.Clock, c.Clock)
	query := f.coupons(db).Where("t.claimed_at <= ?", now)
	if f.Days > 0 {
		query = query.Where("t.claimed_at >= ?", day(now)-int64(f.Days-1)*86400)
	}
	if f.State != "" {
		query = query.Where("? = ?", state, f.State)
	}
	query = query.Session(&gorm.Session{})
	err = query.Select(`COUNT(*) AS total, COUNT(DISTINCT t.owner) AS users,
		COUNT(CASE WHEN t.starts > 0 THEN 1 END) AS activated,
		COUNT(CASE WHEN t.used > 0 THEN 1 END) AS consumed`).Scan(&report).Error
	if err != nil {
		return report, err
	}
	err = f.details(query).Select(`t.id, t.kind, t.hours, t.ratio, t.claimed_at, t.limit_quota, t.used,
		t.owner, u.username, t.friend, ? AS state`, state).
		Order("t.claimed_at DESC, t.id DESC").Find(&report.Items).Error
	return report, err
}

type UsageRow struct {
	RequestID string  `json:"requestId"`
	Owner     int     `json:"owner"`
	Username  string  `json:"username"`
	ID        int     `json:"id"`
	Kind      string  `json:"kind"`
	Ratio     float64 `json:"ratio"`
	Started   int64   `json:"started"`
	State     string  `json:"state"`
	Original  int     `json:"original"`
	Charged   int     `json:"charged"`
}

type UsageReport struct {
	Consumed int64      `json:"consumed"`
	Total    int64      `json:"total"`
	Users    int64      `json:"users"`
	Settled  int64      `json:"settled"`
	Original int64      `json:"original"`
	Charged  int64      `json:"charged"`
	Items    []UsageRow `gorm:"-" json:"items"`
}

func CouponUsage(db *gorm.DB, f ReportFilter, now int64) (UsageReport, error) {
	var report UsageReport
	if !slices.Contains([]string{"", "settled", "reserved", "refunded"}, f.State) {
		return report, ErrInvalid
	}
	if f.Days == 0 {
		f.Days = 90
	}
	// Ordinary referral activity has no coupon. Only settlements contribute
	// to the user count and amounts, even when listing pending or refunded calls.
	query := f.coupons(db).
		Joins("JOIN extension_benefit_usage AS r ON r.ticket_id = t.id AND r.user_id = t.owner").
		Where("r.started BETWEEN ? AND ?", day(now)-int64(f.Days-1)*86400, now).
		Where("r.state IN ?", []string{"settled", "reserved", "refunded"})
	if f.State != "" {
		query = query.Where("r.state = ?", f.State)
	}
	query = query.Session(&gorm.Session{})
	err := query.Select(`COUNT(*) AS total,
		COUNT(DISTINCT CASE WHEN r.state = 'settled' THEN r.user_id END) AS users,
		COUNT(DISTINCT CASE WHEN r.state = 'settled' AND r.original > 0 THEN r.ticket_id END) AS consumed,
		COUNT(CASE WHEN r.state = 'settled' THEN 1 END) AS settled,
		COALESCE(SUM(CASE WHEN r.state = 'settled' THEN r.original ELSE 0 END), 0) AS original,
		COALESCE(SUM(CASE WHEN r.state = 'settled' THEN r.charged ELSE 0 END), 0) AS charged`).
		Scan(&report).Error
	if err != nil {
		return report, err
	}
	err = f.details(query).Select(`r.request_id, t.owner, u.username, t.id, t.kind, t.ratio,
		r.started, r.state, r.original, r.charged`).
		Order("r.started DESC, r.request_id DESC").Find(&report.Items).Error
	return report, err
}
