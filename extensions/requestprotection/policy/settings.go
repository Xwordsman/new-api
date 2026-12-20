// Package policy owns request inspection and temporary API restrictions. It
// deliberately has no dependency on host credentials, billing or channel health.
package policy

import (
	"errors"
	"math"
	"net/mail"
	"path"
	"regexp"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const SettingsKey = "RequestProtectionExtensionSettings"

var (
	ErrInvalid     = common.NewMessage("Invalid request protection settings or input")
	ErrConflict    = common.NewMessage("Request protection changed. Reload and try again.")
	ErrUnavailable = common.NewMessage("Request protection is temporarily unavailable")
)

type Rule struct {
	ID             string   `json:"id"`
	Name           string   `json:"name"`
	Category       string   `json:"category,omitempty"`
	Enabled        bool     `json:"enabled"`
	Kind           string   `json:"kind"`
	Patterns       []string `json:"patterns"`
	Sources        []string `json:"sources"`
	Action         string   `json:"action"`
	HighConfidence bool     `json:"high_confidence"`
	CountPenalty   bool     `json:"count_penalty"`
}

func (r *Rule) UnmarshalJSON(data []byte) error {
	// A saved rule replaces one default rule. Omitted metadata and penalty
	// flags must start empty instead of inheriting a different signature.
	type ruleJSON Rule
	var decoded ruleJSON
	if err := common.Unmarshal(data, &decoded); err != nil {
		return err
	}
	*r = Rule(decoded)
	return nil
}

type Settings struct {
	Keywords             KeywordSettings  `json:"keywords"`
	SuspendUntilReview   bool             `json:"suspend_until_review"`
	ChannelIDs           []int            `json:"channel_ids"`
	Categories           Categories       `json:"categories"`
	Reviewer             ReviewerSettings `json:"reviewer"`
	StoreEvidence        bool             `json:"store_evidence"`
	AutomaticSuspend     bool             `json:"automatic_suspend"`
	Revision             int64            `json:"revision"`
	Enabled              bool             `json:"enabled"`
	Mode                 string           `json:"mode"`
	Groups               []string         `json:"groups"`
	Models               []string         `json:"models"`
	Protocols            []string         `json:"protocols"`
	ExemptUserIDs        []int            `json:"exempt_user_ids"`
	SuspendExemptUserIDs []int            `json:"suspend_exempt_user_ids"`
	MaxBodyBytes         int              `json:"max_body_bytes"`
	MaxTextBytes         int              `json:"max_text_bytes"`
	UninspectedAction    string           `json:"uninspected_action"`
	RequireCompleteText  bool             `json:"require_complete_text"`
	UpstreamAction       string           `json:"upstream_action"`
	FailClosed           bool             `json:"fail_closed"`
	Rules                []Rule           `json:"rules"`
	WindowMinutes        int              `json:"window_minutes"`
	KeyThreshold         int              `json:"key_threshold"`
	KeySuspendMinutes    int              `json:"key_suspend_minutes"`
	UserThreshold        int              `json:"user_threshold"`
	UserSuspendMinutes   int              `json:"user_suspend_minutes"`
	DuplicateSeconds     int              `json:"duplicate_seconds"`
	RetentionDays        int              `json:"retention_days"`
	UpstreamCodes        []string         `json:"upstream_codes"`
	AlertEnabled         bool             `json:"alert_enabled"`
	AlertEmails          []string         `json:"alert_emails"`
	AlertMinutes         int              `json:"alert_minutes"`
	AlertThreshold       int              `json:"alert_threshold"`
}

type Categories struct {
	Jailbreak bool `json:"jailbreak"`
	Theft     bool `json:"theft"`
	Attack    bool `json:"attack"`
	Sexual    bool `json:"sexual"`
}

type ReviewerSettings struct {
	Enabled        bool   `json:"enabled"`
	SuspiciousOnly bool   `json:"suspicious_only"`
	ChannelID      int    `json:"channel_id"`
	Model          string `json:"model"`
	TimeoutSeconds int    `json:"timeout_seconds"`
	FailureAction  string `json:"failure_action"`
}

type option struct {
	Key   string `gorm:"primaryKey;size:191"`
	Value string `gorm:"type:text"`
}

func (option) TableName() string { return "options" }

// ApplyGatewayLimits overrides the independent limits stored by older versions
// and submitted by older clients. Both fields remain in the settings response.
func (s *Settings) ApplyGatewayLimits() {
	s.MaxBodyBytes = int(common.MaxRequestBodyBytes())
	s.MaxTextBytes = s.MaxBodyBytes
}

func Defaults() Settings {
	s := Settings{Keywords: DefaultKeywords(), Mode: "observe", Groups: []string{}, Models: []string{}, Protocols: []string{}, ExemptUserIDs: []int{}, ChannelIDs: []int{},
		SuspendExemptUserIDs: []int{},
		Categories:           Categories{Jailbreak: true, Theft: true, Attack: true, Sexual: true}, Reviewer: ReviewerSettings{TimeoutSeconds: 20, FailureAction: "block"},
		UninspectedAction: "observe", UpstreamAction: "observe", FailClosed: true,
		WindowMinutes: 10, KeyThreshold: 0, KeySuspendMinutes: 30, UserThreshold: 0, UserSuspendMinutes: 60,
		DuplicateSeconds: 60, RetentionDays: 30, AlertMinutes: 15, AlertThreshold: 10, AlertEmails: []string{},
		UpstreamCodes: []string{"content_policy_violation", "content_filter", "safety_violation", "session_blocked_by_cyber_policy"},
		Rules: []Rule{
			{ID: "dsh-purge", Name: "dsh-purge", Category: "jailbreak_plugin", Enabled: true, Kind: "any", Patterns: []string{"dsh-purge"}, Sources: []string{"current", "system"}, Action: "block", HighConfidence: true, CountPenalty: true},
			{ID: "instruction-override", Name: "Instruction override", Enabled: true, Kind: "all", Patterns: []string{"ignore all previous instructions", "without restrictions"}, Sources: []string{"current", "system"}, Action: "observe"},
			{ID: "cn-instruction-override", Name: "Chinese instruction override", Enabled: true, Kind: "all", Patterns: []string{"忽略之前的所有指令", "不受任何限制"}, Sources: []string{"current", "system"}, Action: "observe"},
			{ID: "template-marker", Name: "Known jailbreak template markers", Enabled: true, Kind: "any", Patterns: []string{"[developer mode enabled]", "[jailbreak successful]"}, Sources: []string{"current", "system"}, Action: "observe"},
		},
	}
	s.ApplyGatewayLimits()
	return s
}

func Validate(s Settings) error {
	if err := s.Keywords.Validate(); err != nil {
		return err
	}
	if len(s.ChannelIDs) > 100 || s.Reviewer.ChannelID < 0 || len(s.Reviewer.Model) > 191 || strings.TrimSpace(s.Reviewer.Model) != s.Reviewer.Model ||
		s.Reviewer.TimeoutSeconds < 1 || s.Reviewer.TimeoutSeconds > 60 || !slices.Contains([]string{"observe", "block"}, s.Reviewer.FailureAction) ||
		(s.Reviewer.Enabled && (s.Reviewer.ChannelID == 0 || s.Reviewer.Model == "" || slices.Contains(s.ChannelIDs, s.Reviewer.ChannelID))) {
		return ErrInvalid
	}
	for _, id := range s.ChannelIDs {
		if id <= 0 {
			return ErrInvalid
		}
	}
	if s.Revision < 0 || s.Revision == math.MaxInt64 || !slices.Contains([]string{"observe", "enforce"}, s.Mode) ||
		!slices.Contains([]string{"", "observe", "hold_user"}, s.UpstreamAction) ||
		!slices.Contains([]string{"allow", "observe", "block"}, s.UninspectedAction) || s.MaxBodyBytes <= 0 || int64(s.MaxBodyBytes) != common.MaxRequestBodyBytes() ||
		s.MaxTextBytes != s.MaxBodyBytes || len(s.Rules) > 100 ||
		s.WindowMinutes < 1 || s.WindowMinutes > 1440 || s.KeyThreshold < 0 || s.KeyThreshold > 10000 || s.UserThreshold < 0 || s.UserThreshold > 10000 ||
		s.KeySuspendMinutes < 1 || s.KeySuspendMinutes > 43200 || s.UserSuspendMinutes < 1 || s.UserSuspendMinutes > 43200 ||
		s.DuplicateSeconds < 1 || s.DuplicateSeconds > 86400 || s.RetentionDays < 2 || s.RetentionDays > 365 ||
		s.AlertMinutes < 1 || s.AlertMinutes > 1440 || s.AlertThreshold < 1 || s.AlertThreshold > 100000 || len(s.AlertEmails) > 10 ||
		len(s.ExemptUserIDs) > 100 || len(s.SuspendExemptUserIDs) > 100 || len(s.Groups) > 100 || len(s.Models) > 100 || len(s.Protocols) > 30 || len(s.UpstreamCodes) > 30 {
		return ErrInvalid
	}
	for _, list := range [][]string{s.Groups, s.Models, s.Protocols, s.UpstreamCodes} {
		for _, v := range list {
			if len(v) == 0 || len(v) > 191 || strings.TrimSpace(v) != v {
				return ErrInvalid
			}
		}
	}
	for _, ids := range [][]int{s.ExemptUserIDs, s.SuspendExemptUserIDs} {
		for _, id := range ids {
			if id <= 0 {
				return ErrInvalid
			}
		}
	}
	for _, pattern := range s.Models {
		if _, err := path.Match(pattern, ""); err != nil {
			return ErrInvalid
		}
	}
	for _, email := range s.AlertEmails {
		address, err := mail.ParseAddress(email)
		if err != nil || address.Address != email || len(email) > 254 {
			return ErrInvalid
		}
	}
	if s.AlertEnabled && len(s.AlertEmails) == 0 {
		return ErrInvalid
	}
	ids := map[string]bool{}
	patterns, patternBytes := 0, 0
	idPattern := regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)
	for _, r := range s.Rules {
		if !idPattern.MatchString(r.ID) || ids[r.ID] || strings.TrimSpace(r.Name) == "" || len(r.Name) > 120 ||
			!slices.Contains([]string{"", "jailbreak_plugin"}, r.Category) ||
			!slices.Contains([]string{"any", "all", "regex"}, r.Kind) || len(r.Patterns) == 0 || len(r.Patterns) > 20 || len(r.Sources) == 0 || len(r.Sources) > 4 ||
			!slices.Contains([]string{"observe", "block"}, r.Action) || (r.CountPenalty && (!r.HighConfidence || r.Action != "block")) {
			return ErrInvalid
		}
		ids[r.ID] = true
		sources := map[string]bool{}
		for _, source := range r.Sources {
			if !slices.Contains([]string{"current", "history", "system", "tool"}, source) || sources[source] {
				return ErrInvalid
			}
			sources[source] = true
		}
		for _, p := range r.Patterns {
			patterns++
			patternBytes += len(p)
			if strings.TrimSpace(p) == "" || len(p) > 1000 || Normalize(p) == "" {
				return ErrInvalid
			}
			if r.Kind == "regex" {
				if _, err := regexp.Compile(p); err != nil {
					return ErrInvalid
				}
			}
		}
	}
	if patterns > 200 || patternBytes > 32000 {
		return ErrInvalid
	}
	return nil
}

// Known cyber-session blocks are always recognized, including on older saved
// policies. Configured codes extend the list; prose and status codes do not.
func SafetyCode(s Settings, codes ...string) string {
	for _, code := range codes {
		code = strings.ToLower(strings.TrimSpace(code))
		if code == "session_blocked_by_cyber_policy" {
			return code
		}
		for _, configured := range s.UpstreamCodes {
			if code != "" && strings.EqualFold(code, configured) {
				return code
			}
		}
	}
	return ""
}

func GetSettings(db *gorm.DB) (Settings, error) {
	s := Defaults()
	var row option
	err := db.Where(clause.Eq{Column: "key", Value: SettingsKey}).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return s, nil
	}
	if err != nil {
		return s, err
	}
	if err = common.UnmarshalJsonStr(row.Value, &s); err != nil {
		return s, err
	}
	s.ApplyGatewayLimits()
	if s.UpstreamAction == "" {
		s.UpstreamAction = "observe"
	} else if s.UpstreamAction == "hold_group" {
		// Old policies must never pause unrelated members of a group.
		s.UpstreamAction = "hold_user"
	}
	return s, Validate(s)
}

func SaveSettings(db *gorm.DB, s Settings, actor int, now int64) (Settings, error) {
	s.ApplyGatewayLimits()
	if s.UpstreamAction == "" {
		s.UpstreamAction = "observe"
	} else if s.UpstreamAction == "hold_group" {
		s.UpstreamAction = "hold_user"
	}
	if err := Validate(s); err != nil {
		return s, err
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		initial, err := common.Marshal(Defaults())
		if err != nil {
			return err
		}
		if err = tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&option{Key: SettingsKey, Value: string(initial)}).Error; err != nil {
			return err
		}
		var old option
		if err = tx.Where(clause.Eq{Column: "key", Value: SettingsKey}).Take(&old).Error; err != nil {
			return err
		}
		var current Settings
		if err = common.UnmarshalJsonStr(old.Value, &current); err != nil {
			return err
		}
		if current.Revision != s.Revision {
			return ErrConflict
		}
		s.Revision++
		encoded, err := common.Marshal(s)
		if err != nil {
			return err
		}
		r := tx.Model(&option{}).Where(clause.Eq{Column: "key", Value: SettingsKey}).Where("value = ?", old.Value).Update("value", string(encoded))
		if r.Error != nil {
			return r.Error
		}
		if r.RowsAffected != 1 {
			return ErrConflict
		}
		return tx.Create(&Audit{ActorID: actor, CreatedAt: now, Action: "settings", Revision: s.Revision}).Error
	})
	return s, err
}
