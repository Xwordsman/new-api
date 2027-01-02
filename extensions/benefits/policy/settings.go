package policy

import (
	"bytes"
	"encoding/base64"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"math"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/referral/ledger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	_ "golang.org/x/image/webp"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const Prefix = "benefits:"

var (
	ErrInvalid     = common.NewMessage("Check the benefit settings, channel group and QQ details.")
	ErrUnavailable = common.NewMessage("This benefit is unavailable, expired or already claimed.")
	ErrLimit       = common.NewMessage("The benefit limit has been reached.")
	ErrConflict    = common.NewMessage("Refresh the benefits page and try again.")
	qqID           = regexp.MustCompile(`^[1-9][0-9]{4,11}$`)
)

type Rule struct {
	Enabled bool    `json:"enabled"`
	Hours   int     `json:"hours"`
	Ratio   float64 `json:"ratio"`
	Cap     float64 `json:"cap"`
}

type Settings struct {
	Version       int             `json:"version"`
	Enabled       bool            `json:"enabled"`
	Paused        bool            `json:"paused"`
	Issuing       bool            `json:"issuing"`
	Trial         bool            `json:"trial"`
	Amount        float64         `json:"amount"`
	Days          int             `json:"days"`
	Budget        float64         `json:"budget"`
	InvitedOnly   bool            `json:"invitedOnly"`
	AllowTrial    bool            `json:"allowTrial"`
	Rules         map[string]Rule `json:"rules"`
	Group         string          `json:"group"`
	ClaimDays     int             `json:"claimDays"`
	Qualification string          `json:"qualification"`
	MaxInvites    int             `json:"maxInvites"`
	FirstPayment  float64         `json:"firstPayment"`
	Spend         float64         `json:"spend"`
	Concurrency   int             `json:"concurrency"`
	RPM           int             `json:"rpm"`
	DailyCap      float64         `json:"dailyCap"`
	InviteBudget  float64         `json:"inviteBudget"`
	CostRatio     float64         `json:"costRatio"`
	QQName        string          `json:"qqName"`
	QQNumber      string          `json:"qqNumber"`
	QQLink        string          `json:"qqLink"`
	QR            string          `json:"qr"`

	// Later referrals use Rules["invite"].Hours.
	FirstInviteHours  int `json:"firstInviteHours"`
	SecondInviteHours int `json:"secondInviteHours"`
}

type Config struct {
	ID       int `gorm:"primaryKey"`
	Version  int
	Data     string `gorm:"type:text"`
	QR       string `gorm:"size:360000"`
	FrozenAt int64
	Offset   int64
}

func (Config) TableName() string { return "extension_benefit_settings" }

type Revision struct {
	Version   int `gorm:"primaryKey;autoIncrement:false"`
	ActorID   int
	CreatedAt int64
	Data      string `gorm:"type:text"`
}

func (Revision) TableName() string { return "extension_benefit_revisions" }

func Defaults() Settings {
	return Settings{
		Version: 1, Issuing: true,
		Trial: true, Amount: 0.2, Days: 7, Budget: 20, AllowTrial: true,
		Rules: map[string]Rule{
			"daily":   {Enabled: true, Hours: 1, Ratio: 0.001, Cap: 5},
			"invite":  {Enabled: true, Hours: 3, Ratio: 0.001, Cap: 10},
			"payment": {Hours: 6, Ratio: 0.001, Cap: 20},
			"spend":   {Hours: 12, Ratio: 0.001, Cap: 30},
		},
		ClaimDays: 7, Qualification: "usage", MaxInvites: 10, FirstPayment: 10, Spend: 5,
		FirstInviteHours: 1, SecondInviteHours: 2,
		Concurrency: 1, RPM: 10, DailyCap: 30, InviteBudget: 1000,
		QQName: "Moto API 官方交流群", QQNumber: "1135947685", QQLink: "https://qm.qq.com/q/9HcNGEAwuI",
	}
}

func Migrate(db *gorm.DB) error {
	if err := db.AutoMigrate(&Config{}, &Revision{}, &Member{}, &Ticket{}, &Usage{}); err != nil {
		return err
	}
	return db.Clauses(clause.OnConflict{DoNothing: true}).Create(&Config{ID: 1, Version: 1, Data: common.GetJsonString(Defaults())}).Error
}

// Clock is stopped during a pause. Only coupon times use it. Budgets and
// real payment timestamps are always compared in wall-clock time.
type Campaign struct {
	Settings
	Clock  int64 `json:"clock"`
	legacy *legacyRoute
}

// Old installations used a virtual name and a shared pool (often default).
// Keep their existing grants until an administrator explicitly picks a group.
type legacyRoute struct {
	name   string
	Pool   string   `json:"pool"`
	Models []string `json:"models"`
}

func Read(db *gorm.DB, now int64, image bool) (Campaign, error) {
	var row Config
	if !image {
		db = db.Omit("qr")
	}
	if err := db.First(&row, 1).Error; err != nil {
		return Campaign{}, err
	}
	if row.FrozenAt > 0 {
		now = row.FrozenAt
	}
	var stored struct {
		Settings
		legacyRoute
	}
	if err := common.UnmarshalJsonStr(row.Data, &stored); err != nil {
		return Campaign{}, err
	}
	c := Campaign{Settings: stored.Settings, Clock: now - row.Offset}
	// Older settings only stored the duration now used from the third referral on.
	if c.FirstInviteHours == 0 && c.SecondInviteHours == 0 {
		c.FirstInviteHours = 1
		c.SecondInviteHours = min(2, c.Rules["invite"].Hours)
	}
	if stored.Pool != "" {
		stored.name = c.Group
		c.legacy = &stored.legacyRoute
		c.Group = ""
	}
	c.QR = row.QR
	return c, nil
}

// A pause freezes coupons but keeps the group reserved. Disabling releases it.
func ExclusiveGroup(db *gorm.DB) (string, error) {
	if model.ManualTrialSignup == nil {
		return "", nil
	}
	var row Config
	if err := db.Select("data").First(&row, 1).Error; err != nil {
		return "", err
	}
	var current struct {
		Enabled bool
		Group   string
		Pool    string
	}
	if err := common.UnmarshalJsonStr(row.Data, &current); err != nil {
		return "", err
	}
	if !current.Enabled || current.Pool != "" {
		return "", nil
	}
	return current.Group, nil
}

func SelectableGroup(group string) bool {
	return strings.TrimSpace(group) != "" && utf8.RuneCountInString(group) <= 64 &&
		group != "auto" && !strings.HasPrefix(group, Prefix) && ratio_setting.ContainsGroupRatio(group)
}

func (s Settings) groupModels(db *gorm.DB) ([]string, error) {
	if !SelectableGroup(s.Group) {
		return []string{}, nil
	}
	models, err := model.EnabledModelsByGroup(db, []string{s.Group})
	return models[s.Group], err
}

func quota(usd float64) int {
	q, err := common.QuotaRoundStrict(usd * common.QuotaPerUnit)
	if err != nil {
		return 0
	}
	return q
}

func (s Settings) valid() bool {
	if (s.Enabled || s.Group != "") && !SelectableGroup(s.Group) {
		return false
	}
	if len(s.Rules) != 4 {
		return false
	}
	if !slices.Contains([]string{"usage", "either", "payment"}, s.Qualification) || s.CostRatio < 0 || s.CostRatio > 100 || math.IsNaN(s.CostRatio) || s.FirstPayment <= 0 || s.FirstPayment > 1000000 {
		return false
	}
	if s.Days < 1 || s.Days > 365 || s.ClaimDays < 1 || s.ClaimDays > 365 || s.MaxInvites < 1 || s.MaxInvites > 10000 || s.Concurrency < 1 || s.Concurrency > 100 || s.RPM < 1 || s.RPM > 10000 {
		return false
	}
	for _, v := range []float64{s.Amount, s.Budget, s.Spend, s.DailyCap, s.InviteBudget} {
		if quota(v) <= 0 {
			return false
		}
	}
	if s.Budget < s.Amount {
		return false
	}
	for _, kind := range []string{"daily", "invite", "payment", "spend"} {
		r := s.Rules[kind]
		if r.Hours < 1 || r.Hours > 8760 || r.Ratio < 0.000001 || r.Ratio >= 1 || math.IsNaN(r.Ratio) || quota(r.Cap) <= 0 {
			return false
		}
	}
	if s.FirstInviteHours < 1 || s.SecondInviteHours < s.FirstInviteHours || s.SecondInviteHours > s.Rules["invite"].Hours {
		return false
	}
	if s.Rules["invite"].Enabled && s.InviteBudget < s.Rules["invite"].Cap {
		return false
	}
	u, err := url.Parse(s.QQLink)
	if err != nil || len(s.QQLink) > 512 || u.Scheme != "https" || u.User != nil || u.Port() != "" ||
		!strings.HasSuffix(strings.ToLower(u.Hostname()), ".qq.com") || strings.ContainsAny(u.Host, `\%`) {
		return false
	}
	if !qqID.MatchString(s.QQNumber) || strings.TrimSpace(s.QQName) == "" || len(s.QQName) > 150 {
		return false
	}
	if s.QR == "" {
		return true
	}
	header, encoded, ok := strings.Cut(s.QR, ",")
	if !ok || len(encoded) > 350000 {
		return false
	}
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(raw) > 256*1024 {
		return false
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 2048 || cfg.Height > 2048 || !slices.Contains([]string{"jpeg", "png", "webp"}, format) || header != "data:image/"+format+";base64" {
		return false
	}
	_, _, err = image.Decode(bytes.NewReader(raw))
	return err == nil
}

func Save(db *gorm.DB, s Settings, actor int, now int64) error {
	if !s.valid() {
		return ErrInvalid
	}
	return db.Transaction(func(tx *gorm.DB) error {
		var row Config
		if err := ledger.Lock(tx).First(&row, 1).Error; err != nil {
			return err
		}
		if row.Version != s.Version {
			return ErrConflict
		}
		if s.Enabled && !s.Paused {
			models, err := s.groupModels(tx)
			if err != nil {
				return err
			}
			if len(models) == 0 {
				return ErrInvalid
			}
		}
		if s.Enabled && s.Issuing && (s.InvitedOnly || s.Rules["invite"].Enabled || s.Rules["payment"].Enabled || s.Rules["spend"].Enabled) {
			referral, err := ledger.GetSettings(tx)
			if err != nil {
				return err
			}
			if !referral.Enabled {
				return common.NewMessage("Enable referrals before using invitation benefits.")
			}
		}
		if !s.Enabled || s.Paused {
			if row.FrozenAt == 0 {
				row.FrozenAt = now
			}
		} else if row.FrozenAt > 0 {
			row.Offset += max(0, now-row.FrozenAt)
			row.FrozenAt = 0
		}
		s.Version++
		row.Version = s.Version
		row.QR, s.QR = s.QR, ""
		row.Data = common.GetJsonString(s)
		result := tx.Model(&Config{}).Where("id = ? AND version = ?", 1, s.Version-1).Select("version", "data", "qr", "frozen_at", "offset").Updates(&row)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrConflict
		}
		return tx.Create(&Revision{Version: s.Version, ActorID: actor, CreatedAt: now, Data: row.Data}).Error
	})
}
