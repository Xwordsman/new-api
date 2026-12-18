package model

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/checkin/policy"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

var ErrOrderFilter = errors.New("invalid order filter")
var orderTimezone = time.FixedZone("UTC+8", 8*60*60)

type OrderStats struct {
	Date    string          `json:"date,omitempty"`
	Revenue decimal.Decimal `json:"revenue"`
	Count   int             `json:"count"`
	Users   int             `json:"users"`
	Average decimal.Decimal `json:"average"`
	buyers  map[int]struct{}
}

func (stats *OrderStats) add(userID int, amount decimal.Decimal) {
	if stats.buyers == nil {
		stats.buyers = make(map[int]struct{})
	}
	stats.buyers[userID] = struct{}{}
	stats.Users = len(stats.buyers)
	stats.Count++
	stats.Revenue = stats.Revenue.Add(amount)
}

func (stats *OrderStats) finish() {
	if stats.Count > 0 {
		stats.Average = stats.Revenue.DivRound(decimal.NewFromInt(int64(stats.Count)), 2)
	}
	stats.buyers = nil
}

type OrderOverview struct {
	Today     OrderStats   `json:"today"`
	Yesterday OrderStats   `json:"yesterday"`
	Total     OrderStats   `json:"total"`
	Daily     []OrderStats `json:"daily"`
}

// UI date filters are inclusive calendar days in Beijing time.
func orderDates(start, end string) (time.Time, time.Time, error) {
	var from, until time.Time
	var err error
	if start != "" {
		from, err = time.ParseInLocation(time.DateOnly, start, orderTimezone)
		if err != nil {
			return from, until, ErrOrderFilter
		}
	}
	if end != "" {
		until, err = time.ParseInLocation(time.DateOnly, end, orderTimezone)
		if err != nil || until.Before(from) {
			return from, until, ErrOrderFilter
		}
		until = until.AddDate(0, 0, 1)
	}
	return from, until, nil
}

func GetOrderOverview(ctx context.Context, start, end string, now time.Time) (*OrderOverview, error) {
	now = now.In(orderTimezone)
	today := now.Format(time.DateOnly)
	yesterday := now.AddDate(0, 0, -1).Format(time.DateOnly)
	if start == "" && end == "" {
		start = now.AddDate(0, 0, -29).Format(time.DateOnly)
		end = today
	}
	from, until, err := orderDates(start, end)
	if err != nil || from.IsZero() || until.IsZero() || until.Sub(from) > 366*24*time.Hour {
		return nil, ErrOrderFilter
	}
	result := &OrderOverview{}
	for day := from; day.Before(until); day = day.AddDate(0, 0, 1) {
		result.Daily = append(result.Daily, OrderStats{Date: day.Format(time.DateOnly)})
	}
	// The graph's date range never changes today's or lifetime totals. Use only
	// payment evidence, with the original rate and cumulative refunds.
	query := DB.WithContext(ctx).Model(&policy.PaymentRecord{}).
		Select("user_id, paid_at, amount, currency, refunded_amount, cny_per_usd, usd_per_unit").
		Where("status = ? AND provider <> ?", policy.PaymentStatusPriced, PaymentProviderBalance)
	rows, err := query.Rows()
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var p policy.PaymentRecord
		if err := query.ScanRows(rows, &p); err != nil {
			return nil, err
		}
		net, err := policy.PaymentNetValue(p, "CNY")
		if err != nil {
			return nil, err
		}
		if !net.IsPositive() {
			continue
		}
		result.Total.add(p.UserID, net)
		paid := time.Unix(p.PaidAt, 0).In(orderTimezone)
		switch paid.Format(time.DateOnly) {
		case today:
			result.Today.add(p.UserID, net)
		case yesterday:
			result.Yesterday.add(p.UserID, net)
		}
		if !paid.Before(from) && paid.Before(until) {
			result.Daily[int(paid.Sub(from)/(24*time.Hour))].add(p.UserID, net)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	result.Today.finish()
	result.Yesterday.finish()
	result.Total.finish()
	for i := range result.Daily {
		result.Daily[i].finish()
	}
	return result, nil
}

type OrderFilter struct {
	Start  string `form:"start"`
	End    string `form:"end"`
	User   string `form:"user" binding:"max=128"`
	Order  string `form:"order" binding:"max=255"`
	Method string `form:"method" binding:"max=50"`
	Status string `form:"status" binding:"omitempty,oneof=success pending expired failed refunded partial unpriced paid"`
	Min    string `form:"min" binding:"max=18"`
	Max    string `form:"max" binding:"max=18"`
	Page   int    `form:"p,default=1" binding:"min=1,max=1000000"`
	Size   int    `form:"page_size,default=20" binding:"min=1,max=100"`
}

type PaymentOrder struct {
	ID       int              `json:"id"`
	TradeNo  string           `json:"trade_no"`
	Source   string           `json:"source"`
	UserID   int              `json:"user_id"`
	Username string           `json:"username"`
	Provider string           `json:"provider"`
	Method   string           `json:"method"`
	Time     int64            `json:"time"`
	Status   string           `json:"status"`
	Amount   string           `json:"amount"`
	Currency string           `json:"currency"`
	Refunded string           `json:"refunded"`
	Net      *decimal.Decimal `json:"net"`
	Quota    *int             `json:"quota"`
}

type OrderPage struct {
	Items   []PaymentOrder  `json:"items"`
	Total   int             `json:"total"`
	Revenue decimal.Decimal `json:"revenue"`
}

// A successful subscription may also appear in top_ups. Use its subscription
// row once. Include native orders with no payment evidence for reconciliation.
func paymentOrderQuery(db *gorm.DB) *gorm.DB {
	paid := db.Table("extension_checkin_payments p").
		Select(`COALESCE(s.id,t.id,p.id) AS id, p.trade_no,p.source,p.user_id,p.provider,
 COALESCE(NULLIF(s.payment_method,''),NULLIF(t.payment_method,''),p.provider) AS method,
 p.paid_at,p.status,p.amount,p.currency,p.refunded_amount,p.cny_per_usd,p.usd_per_unit,
 t.amount AS units,t.money`).
		Joins("LEFT JOIN top_ups t ON p.source = 'topup' AND t.trade_no = p.trade_no AND t.user_id = p.user_id").
		Joins("LEFT JOIN subscription_orders s ON p.source = 'subscription' AND s.trade_no = p.trade_no AND s.user_id = p.user_id").
		Where("p.provider <> ?", PaymentProviderBalance)
	native := func(table, source, units string) *gorm.DB {
		return db.Table(table+" o").
			Select(`o.id,o.trade_no,? AS source,o.user_id,o.payment_provider,
 COALESCE(NULLIF(o.payment_method,''),o.payment_provider),
 COALESCE(NULLIF(o.complete_time,0),o.create_time),o.status,'','','','','',`+units+`,o.money`, source).
			Where("COALESCE(o.payment_provider,'') <> ? AND COALESCE(o.payment_method,'') <> ?", PaymentProviderBalance, PaymentMethodBalance).
			Where("NOT EXISTS (SELECT 1 FROM extension_checkin_payments p WHERE p.trade_no = o.trade_no)")
	}
	topups := native("top_ups", policy.PaymentSourceTopUp, "o.amount").
		Where("NOT EXISTS (SELECT 1 FROM subscription_orders s WHERE s.trade_no = o.trade_no)")
	subscriptions := native("subscription_orders", policy.PaymentSourceSubscription, "NULL")
	return db.Table("(? UNION ALL ? UNION ALL ?) AS orders_view", paid, topups, subscriptions).
		Joins("LEFT JOIN users u ON u.id = orders_view.user_id").Select("orders_view.*, u.username").
		Order("orders_view.paid_at DESC, orders_view.id DESC, orders_view.trade_no DESC")
}

func orderAmountBound(value string) (*decimal.Decimal, error) {
	if value == "" {
		return nil, nil
	}
	if strings.Trim(value, "0123456789.") != "" {
		return nil, ErrOrderFilter
	}
	amount, err := decimal.NewFromString(value)
	if err != nil {
		return nil, ErrOrderFilter
	}
	return &amount, nil
}

type orderRow struct {
	policy.PaymentRecord `gorm:"embedded"`
	Username, Method     string
	Units                int64
	Money                float64
}

func (row orderRow) paymentOrder() (PaymentOrder, error) {
	item := PaymentOrder{
		ID: row.ID, TradeNo: row.TradeNo, Source: row.Source, UserID: row.UserID,
		Username: row.Username, Provider: row.Provider, Method: row.Method, Time: row.PaidAt,
		Status: row.Status, Amount: row.Amount, Currency: row.Currency, Refunded: row.RefundedAmount,
	}
	// Stripe wallet orders store credited units in Money. Only the payment record has the actual charge.
	stripeTopUp := row.Source == policy.PaymentSourceTopUp && (row.Provider == PaymentProviderStripe || row.Method == PaymentMethodStripe)
	if item.Amount == "" && row.Money > 0 && !stripeTopUp {
		item.Amount = decimal.NewFromFloat(row.Money).String()
		if row.Provider == PaymentProviderEpay {
			item.Currency = "CNY"
		}
	}
	switch row.Status {
	case policy.PaymentStatusPriced:
		net, err := policy.PaymentNetValue(row.PaymentRecord, "CNY")
		if err != nil {
			return item, err
		}
		item.Net = &net
		item.Status = common.TopUpStatusSuccess
		if refunded, _ := decimal.NewFromString(row.RefundedAmount); refunded.IsPositive() {
			item.Status = "partial"
			if net.IsZero() {
				item.Status = "refunded"
			}
		}
	case common.TopUpStatusSuccess:
		// Manual credits and some legacy orders lack a verified payment amount.
		item.Status = policy.PaymentStatusUnpriced
	default:
		if row.Status != policy.PaymentStatusUnpriced {
			return item, nil
		}
	}
	if row.Source == policy.PaymentSourceTopUp {
		units := decimal.NewFromInt(row.Units)
		if stripeTopUp {
			units = decimal.NewFromFloat(row.Money)
		}
		if row.Provider != PaymentProviderCreem || row.Status == common.TopUpStatusSuccess {
			units = units.Mul(decimal.NewFromFloat(common.QuotaPerUnit))
		}
		if quota, err := common.WalletQuotaFromDecimalStrict(units); err == nil && quota > 0 {
			item.Quota = &quota
		}
	}
	return item, nil
}

func GetOrders(ctx context.Context, filter OrderFilter) (*OrderPage, error) {
	if filter.Page < 1 || filter.Page > 1000000 || filter.Size < 1 || filter.Size > 100 {
		return nil, ErrOrderFilter
	}
	from, until, err := orderDates(filter.Start, filter.End)
	if err != nil {
		return nil, err
	}
	minimum, err := orderAmountBound(filter.Min)
	if err != nil {
		return nil, err
	}
	maximum, err := orderAmountBound(filter.Max)
	if err != nil || (minimum != nil && maximum != nil && minimum.GreaterThan(*maximum)) {
		return nil, ErrOrderFilter
	}
	db := DB.WithContext(ctx)
	query := paymentOrderQuery(db)
	if !from.IsZero() {
		query = query.Where("orders_view.paid_at >= ?", from.Unix())
	}
	if !until.IsZero() {
		query = query.Where("orders_view.paid_at < ?", until.Unix())
	}
	if filter.Method != "" {
		query = query.Where("orders_view.method = ?", filter.Method)
	}
	rows, err := query.Rows()
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := &OrderPage{Items: []PaymentOrder{}}
	offset := (filter.Page - 1) * filter.Size
	user, order := strings.ToLower(strings.TrimSpace(filter.User)), strings.ToLower(strings.TrimSpace(filter.Order))
	// Apply amount filters after exact snapshot conversion. Keep only the requested
	// page in memory while summing every matching order.
	for rows.Next() {
		var row orderRow
		if err := query.ScanRows(rows, &row); err != nil {
			return nil, err
		}
		if user != "" && strconv.Itoa(row.UserID) != user && !strings.Contains(strings.ToLower(row.Username), user) {
			continue
		}
		if order != "" && strconv.Itoa(row.ID) != order && !strings.Contains(strings.ToLower(row.TradeNo), order) {
			continue
		}
		item, err := row.paymentOrder()
		if err != nil {
			return nil, err
		}
		if filter.Status == "paid" {
			if item.Net == nil || !item.Net.IsPositive() {
				continue
			}
		} else if filter.Status != "" && item.Status != filter.Status {
			continue
		}
		if minimum != nil && (item.Net == nil || item.Net.LessThan(*minimum)) {
			continue
		}
		if maximum != nil && (item.Net == nil || item.Net.GreaterThan(*maximum)) {
			continue
		}
		if item.Net != nil {
			result.Revenue = result.Revenue.Add(*item.Net)
		}
		result.Total++
		if result.Total > offset && len(result.Items) < filter.Size {
			result.Items = append(result.Items, item)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := loadRedemptionQuotas(db, result.Items); err != nil {
		return nil, err
	}
	return result, nil
}

func loadRedemptionQuotas(db *gorm.DB, items []PaymentOrder) error {
	byCode := make(map[int]*PaymentOrder)
	ids := make([]int, 0)
	for i, item := range items {
		if item.Source != policy.PaymentSourceRedemption {
			continue
		}
		id, err := strconv.Atoi(strings.TrimPrefix(item.TradeNo, "redemption:"))
		if err != nil {
			continue
		}
		ids = append(ids, id)
		byCode[id] = &items[i]
	}
	if len(ids) == 0 {
		return nil
	}
	var codes []Redemption
	if err := db.Unscoped().Select("id,quota").Where("id IN ? AND code_type = ?", ids, "sale").Find(&codes).Error; err != nil {
		return err
	}
	for _, code := range codes {
		byCode[code.Id].Quota = &code.Quota
	}
	return nil
}
