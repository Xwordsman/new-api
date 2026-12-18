package policy

import (
	"database/sql/driver"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

const ProbabilityTotal = 1000000 // One unit is 0.0001 percent.

type Prize struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Kind   string `json:"kind"`
	Quota  int    `json:"quota"`
	Weight int    `json:"weight"`
	Stock  int64  `json:"stock"` // Total inventory, zero means unlimited; never reset on settings edits.
	Color  string `json:"color"`
}

type MultiTier struct {
	Count      int  `json:"count"`
	Enabled    bool `json:"enabled"`
	Weight     int  `json:"weight"`
	BonusQuota int  `json:"bonus_quota"`
}

type MultiSettings struct {
	Enabled        bool        `json:"enabled"`
	BonusEnabled   bool        `json:"bonus_enabled"`
	UserDailyQuota int         `json:"user_daily_quota"`
	SiteDailyQuota int         `json:"site_daily_quota"`
	Tiers          []MultiTier `json:"tiers"`
}

type Settings struct {
	ID                     int            `json:"-" gorm:"primaryKey;autoIncrement:false"`
	Version                int            `json:"version"`
	SchemeVersion          int            `json:"-"`
	CutoverPaymentID       int            `json:"-"`
	CutoverAt              int64          `json:"cutover_at"`
	Enabled                bool           `json:"enabled"`
	ThresholdAmount        string         `json:"threshold_amount" gorm:"type:varchar(48)"`
	Currency               string         `json:"currency" gorm:"type:varchar(8)"`
	RechargeMode           string         `json:"recharge_mode" gorm:"type:varchar(16)"`
	LookbackDays           int            `json:"lookback_days"`
	IncludeSubscriptions   bool           `json:"include_subscriptions"`
	EligibilityDays        int            `json:"eligibility_days"`
	RenewOnRecharge        bool           `json:"renew_on_recharge"`
	DailyAttempts          int            `json:"daily_attempts"`
	Timezone               string         `json:"timezone" gorm:"type:varchar(64)"`
	StartsAt               int64          `json:"starts_at"`
	EndsAt                 int64          `json:"ends_at"`
	AllowedGroups          string         `json:"allowed_groups" gorm:"type:text"` // Comma separated; empty means all.
	DailyBudgetQuota       int            `json:"daily_budget_quota"`
	TotalBudgetQuota       int            `json:"total_budget_quota"`
	UserCapQuota           int            `json:"user_cap_quota"`
	FollowRegistrationRisk bool           `json:"follow_registration_risk"`
	RequireTurnstile       bool           `json:"require_turnstile"`
	ShowWinners            bool           `json:"show_winners"`
	PrizeJSON              string         `json:"-" gorm:"type:text"`
	Prizes                 []Prize        `json:"prizes" gorm:"-"`
	MultiJSON              string         `json:"-" gorm:"type:text"`
	Multi                  *MultiSettings `json:"multi,omitempty" gorm:"-"`
}

func (Settings) TableName() string { return "extension_lucky_draw_settings" }

type Account struct {
	UserID           int    `json:"user_id" gorm:"primaryKey;autoIncrement:false"`
	State            string `json:"state" gorm:"type:varchar(16)"`
	Reason           string `json:"reason" gorm:"type:varchar(500)"`
	UpdatedBy        int    `json:"updated_by"`
	UpdatedAt        int64  `json:"updated_at"`
	Attempts         int    `json:"attempts"`
	NextResetAt      int64  `json:"next_reset_at"`
	TotalDraws       int64  `json:"total_draws"`
	TotalQuota       int    `json:"total_quota"`
	EarnedUnits      string `json:"-" gorm:"type:text"` // Exact rational, including partial progress.
	ManualChances    int64  `json:"manual_chances"`
	SpentChances     int64  `json:"spent_chances"`
	RemainingChances int64  `json:"remaining_chances" gorm:"-"`
}

func (Account) TableName() string { return "extension_lucky_draw_accounts" }

// One immutable earning rule per payment. Refunds only revise its net units;
// retries, later configuration changes and activity toggles cannot reprice it.
type ChancePayment struct {
	PaymentID       int    `json:"payment_id" gorm:"primaryKey;autoIncrement:false"`
	UserID          int    `json:"user_id" gorm:"index"`
	TradeNo         string `json:"trade_no" gorm:"type:varchar(191)"`
	Included        bool   `json:"included"`
	Mode            string `json:"mode" gorm:"type:varchar(16)"`
	PaidAt          int64  `json:"paid_at"`
	CNYPerUSD       string `json:"-" gorm:"type:varchar(48)"`
	MatchedAmount   string `json:"matched_amount" gorm:"type:varchar(80)"`
	ThresholdAmount string `json:"threshold_amount" gorm:"type:varchar(48)"`
	Currency        string `json:"currency" gorm:"type:varchar(8)"`
	Units           string `json:"-" gorm:"type:text"`
	NetAmount       string `json:"net_amount" gorm:"type:varchar(80)"`
	SettingsVersion int    `json:"settings_version"`
	CreatedAt       int64  `json:"created_at"`
	UpdatedAt       int64  `json:"updated_at"`
}

func (ChancePayment) TableName() string { return "extension_lucky_draw_payments" }

type Pool struct {
	ID          int   `json:"-" gorm:"primaryKey;autoIncrement:false"`
	NextResetAt int64 `json:"next_reset_at"`
	DailyQuota  int   `json:"daily_quota"`
	TotalQuota  int   `json:"total_quota"`
	TotalDraws  int64 `json:"total_draws"`
}

func (Pool) TableName() string { return "extension_lucky_draw_pool" }

type Stock struct {
	PrizeID string `json:"prize_id" gorm:"type:varchar(40);primaryKey"`
	Awarded int64  `json:"awarded"`
}

func (Stock) TableName() string { return "extension_lucky_draw_stock" }

// AwardItems stores ordered public results separately from the private settings snapshot.
type AwardItems []Award

type Award struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Quota int    `json:"quota"`
}

func (items AwardItems) Value() (driver.Value, error) {
	if len(items) == 0 {
		return nil, nil
	}
	encoded, err := common.Marshal(items)
	return string(encoded), err
}

func (items *AwardItems) Scan(value any) error {
	switch v := value.(type) {
	case nil:
		*items = nil
		return nil
	case []byte:
		return common.Unmarshal(v, items)
	case string:
		return common.UnmarshalJsonStr(v, items)
	default:
		return ErrInvalid
	}
}

type Record struct {
	ID              int        `json:"id" gorm:"primaryKey"`
	UserID          int        `json:"user_id" gorm:"not null;uniqueIndex:idx_lucky_request;index"`
	RequestKey      string     `json:"request_key" gorm:"type:varchar(64);not null;uniqueIndex:idx_lucky_request"`
	PrizeID         string     `json:"prize_id" gorm:"type:varchar(40)"`
	PrizeName       string     `json:"prize_name" gorm:"type:varchar(100)"`
	QuotaAwarded    int        `json:"quota_awarded"`
	CreatedAt       int64      `json:"created_at" gorm:"index"`
	SettingsVersion int        `json:"settings_version"`
	Snapshot        string     `json:"-" gorm:"type:text"`
	DrawCount       int        `json:"draw_count" gorm:"default:1"`
	Items           AwardItems `json:"items,omitempty" gorm:"type:text"`
	BonusEligible   bool       `json:"bonus_eligible"`
	BonusQuota      int        `json:"bonus_quota"`
}

func (Record) TableName() string { return "extension_lucky_draw_records" }

type Audit struct {
	ID        int    `json:"id" gorm:"primaryKey"`
	ActorID   int    `json:"actor_id"`
	UserID    int    `json:"user_id" gorm:"index"`
	Action    string `json:"action" gorm:"type:varchar(32)"`
	Detail    string `json:"detail" gorm:"type:text"`
	CreatedAt int64  `json:"created_at"`
}

func (Audit) TableName() string { return "extension_lucky_draw_audits" }

type HostUser struct {
	ID        int
	Status    int
	Quota     int
	Group     string
	DeletedAt gorm.DeletedAt
}

func (HostUser) TableName() string { return "users" }

type Result struct {
	Record Record  `json:"record"`
	Prizes []Prize `json:"prizes"`
	Replay bool    `json:"replay"`
}

type DashboardData struct {
	Options              []DrawOption `json:"options"`
	Rules                Settings     `json:"rules"`
	Account              Account      `json:"account"`
	QualifiedAmount      string       `json:"qualified_amount"`
	RemainingAmount      string       `json:"remaining_amount"`
	AvailablePrincipal   string       `json:"available_principal"`
	ExpiresAt            int64        `json:"expires_at"`
	RemainingAttempts    int          `json:"remaining_attempts"`
	Reason               string       `json:"reason"`
	Drawable             bool         `json:"drawable"`
	VerificationRequired bool         `json:"verification_required"`
}

type DrawOption struct {
	Count        int    `json:"count"`
	Reason       string `json:"reason"`
	BonusQuota   int    `json:"bonus_quota"`
	BonusLimited bool   `json:"bonus_limited"`
}
