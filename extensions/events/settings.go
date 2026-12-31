package events

import (
	"net/url"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/events/newyear"
	"github.com/QuantumNous/new-api/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	optionKey       = newyear.OptionKey
	maxSettingsSize = 512 << 10
)

var (
	slugPattern  = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)
	colorPattern = regexp.MustCompile(`^#[a-fA-F0-9]{6}$`)
	errInvalid   = common.NewMessage("Invalid event settings")
	errConflict  = common.NewMessage("Events changed. Reload before saving.")
)

type Settings struct {
	NewYear  bool    `json:"new_year,omitempty"`
	Revision int64   `json:"revision"`
	Events   []Event `json:"events"`
}

type Event struct {
	NewYear     bool     `json:"new_year,omitempty"`
	Slug        string   `json:"slug"`
	State       string   `json:"state"`
	StartsAt    int64    `json:"starts_at"`
	EndsAt      int64    `json:"ends_at"`
	Title       string   `json:"title"`
	Subtitle    string   `json:"subtitle"`
	Image       string   `json:"image"`
	Color       string   `json:"color"`
	NavLabel    string   `json:"nav_label"`
	Icon        string   `json:"icon"`
	CTA         string   `json:"cta"`
	Countdown   bool     `json:"countdown"`
	Tiers       []Tier   `json:"tiers"`
	Recommended int      `json:"recommended"`
	Groups      []string `json:"groups"`
	Rules       string   `json:"rules"`
	FAQ         string   `json:"faq"`
}

// Amount is the CNY sale price. Standard event codes include the bonus.
type Tier struct {
	Amount int     `json:"amount"`
	Bonus  float64 `json:"bonus"`
	URL    string  `json:"url,omitempty"`
}

func validURL(raw string) bool {
	if raw == "" {
		return true
	}
	u, err := url.Parse(raw)
	return err == nil && len(raw) <= 2048 && u.Scheme == "https" && u.Hostname() != "" && u.User == nil && !strings.ContainsAny(raw, "\\\r\n\t ")
}

func (s *Settings) normalizeAndValidate() error {
	if s.Revision < 0 || s.Revision > 1<<53-1 || s.Events == nil || len(s.Events) > 64 {
		return errInvalid
	}
	seen := make(map[string]bool)
	for i := range s.Events {
		e := &s.Events[i]
		if e.NewYear || s.NewYear && e.Slug == newyear.Slug {
			return errInvalid
		}
		e.NavLabel = strings.TrimSpace(e.NavLabel)
		if e.Groups == nil {
			e.Groups = []string{}
		}
		if !slugPattern.MatchString(e.Slug) || len(e.Slug) > 64 || seen[e.Slug] || !slices.Contains([]string{"draft", "published", "offline", "archived"}, e.State) {
			return errInvalid
		}
		seen[e.Slug] = true
		if e.StartsAt <= 0 || e.EndsAt <= e.StartsAt || e.EndsAt > 253402300799 {
			return errInvalid
		}
		if strings.TrimSpace(e.Title) == "" || utf8.RuneCountInString(e.Title) > 80 || utf8.RuneCountInString(e.Subtitle) > 300 ||
			utf8.RuneCountInString(e.NavLabel) > 16 || utf8.RuneCountInString(e.CTA) > 32 ||
			utf8.RuneCountInString(e.Rules) > 8000 || utf8.RuneCountInString(e.FAQ) > 8000 {
			return errInvalid
		}
		if !colorPattern.MatchString(e.Color) || !slices.Contains([]string{"gift", "sparkles", "zap"}, e.Icon) ||
			(e.Image != "/images/moto-double12.webp" && !validURL(e.Image)) {
			return errInvalid
		}
		if len(e.Groups) > 64 || len(e.Tiers) == 0 || len(e.Tiers) > 24 {
			return errInvalid
		}
		for i, group := range e.Groups {
			if strings.TrimSpace(group) == "" || len(group) > 256 || slices.Contains(e.Groups[:i], group) {
				return errInvalid
			}
		}
		previous, recommended := 0, false
		for _, tier := range e.Tiers {
			if tier.Amount <= previous || tier.Amount > 1_000_000 || tier.Bonus < 0 || tier.Bonus > 1_000_000 || tier.Bonus != float64(int(tier.Bonus)) || !validURL(tier.URL) {
				return errInvalid
			}
			previous = tier.Amount
			recommended = recommended || e.Recommended == tier.Amount
		}
		if !recommended {
			return errInvalid
		}
	}
	return nil
}

func readSettings(db *gorm.DB) (Settings, string, error) {
	s := Settings{Events: []Event{}}
	var row model.Option
	result := db.Where(clause.Eq{Column: "key", Value: optionKey}).Limit(1).Find(&row)
	if result.Error != nil {
		return s, "", result.Error
	}
	if result.RowsAffected == 0 {
		return s, "", nil
	}
	if len(row.Value) > maxSettingsSize || common.UnmarshalJsonStr(row.Value, &s) != nil || s.normalizeAndValidate() != nil {
		return s, "", errInvalid
	}
	return s, row.Value, nil
}

func saveSettings(db *gorm.DB, s Settings) (Settings, error) {
	if s.Revision == 1<<53-1 || s.normalizeAndValidate() != nil {
		return s, errInvalid
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		initial := model.Option{Key: optionKey, Value: `{"revision":0,"events":[]}`}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&initial).Error; err != nil {
			return err
		}
		current, raw, err := readSettings(tx)
		if err != nil {
			return err
		}
		if current.Revision != s.Revision {
			return errConflict
		}
		s.Revision++
		encoded, err := common.Marshal(s)
		if err != nil || len(encoded) > maxSettingsSize {
			return errInvalid
		}
		result := tx.Model(&model.Option{}).Where(clause.Eq{Column: "key", Value: optionKey}).Where("value = ?", raw).Update("value", string(encoded))
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return errConflict
		}
		return nil
	})
	return s, err
}

// Direct links keep a recap after expiry. The main page follows the most
// recently started live event, with the first entry winning a tie.
func (s Settings) published(slug string, now int64) *Event {
	if s.NewYear && (slug == newyear.Slug || slug == "" && now >= newyear.Start && now < newyear.End) {
		return newYearEvent()
	}
	var current *Event
	for i := range s.Events {
		e := &s.Events[i]
		if e.State != "published" || e.StartsAt > now {
			continue
		}
		if slug == e.Slug {
			return e
		}
		if slug == "" && now < e.EndsAt && (current == nil || current.StartsAt < e.StartsAt) {
			current = e
		}
	}
	return current
}
