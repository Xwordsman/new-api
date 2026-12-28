package engine

import (
	"crypto/rand"
	"fmt"
	randv2 "math/rand/v2"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/requestcontent"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type Config struct {
	ID        int `gorm:"primaryKey"`
	Revision  int64
	Content   string `gorm:"type:text"`
	DigestKey string `gorm:"size:64" json:"-"`
	Actor     int
}

func (Config) TableName() string { return "extension_moderation_settings" }

type State struct {
	ID         string `gorm:"primaryKey;size:64" json:"id"`
	UserID     int    `json:"user_id"`
	TokenID    int    `json:"token_id"`
	Reliable   bool   `json:"reliable"`
	Requests   int64  `json:"requests"`
	NextCheck  int64  `json:"next_check"`
	Interval   int64  `json:"interval"`
	LastCheck  int64  `json:"last_check"`
	ReleasedAt int64  `json:"released_at"`
	ExpiresAt  int64  `json:"expires_at"`
	Cause      int64  `json:"cause"`
	Actor      int    `json:"actor"`
	Scope      string `gorm:"size:16" json:"scope"`
	LastSeen   int64  `gorm:"index;autoUpdateTime:false" json:"last_seen"`
}

func (State) TableName() string { return "extension_moderation_sessions" }

type Event struct {
	ID          int64   `gorm:"primaryKey" json:"id"`
	Fingerprint string  `gorm:"size:64;uniqueIndex" json:"-"`
	Session     string  `gorm:"size:64;index" json:"session"`
	UserID      int     `gorm:"index:idx_moderation_origin" json:"user_id"`
	TokenID     int     `gorm:"index:idx_moderation_origin" json:"token_id"`
	Started     int64   `json:"-"`
	Created     int64   `gorm:"index;index:idx_moderation_origin" json:"created"`
	RequestID   string  `gorm:"size:191;index" json:"request_id"`
	Kind        string  `gorm:"size:16;index" json:"kind"`
	Revision    int64   `json:"revision"`
	Mode        string  `json:"mode"`
	Model       string  `json:"model"`
	GroupName   string  `json:"group_name"`
	ChannelID   int     `json:"channel_id"`
	Reliable    bool    `json:"reliable"`
	Retry       int     `json:"retry"`
	Duplicates  int     `json:"duplicates"`
	Partial     string  `json:"partial"`
	Priority    bool    `json:"priority"`
	Urgent      bool    `json:"urgent"`
	Verdict     string  `json:"verdict"`
	Category    string  `json:"category"`
	Severity    string  `json:"severity"`
	Confidence  float64 `json:"confidence"`
	Source      string  `json:"source"`
	Action      string  `json:"action"`
	Scope       string  `json:"scope"`
	Counted     bool    `json:"counted"`
	Review      string  `json:"review"`
	Actor       int     `json:"actor"`
	LatencyMS   int64   `json:"latency_ms"`
	Reviewer    string  `json:"reviewer"`
	Tokens      int64   `json:"tokens"`
	WarnUser    bool    `gorm:"-" json:"-"`
	Notified    bool    `json:"notified"`
	Evidence    string  `gorm:"type:text" json:"evidence,omitempty"`
	Reason      string  `gorm:"type:text" json:"reason,omitempty"`
	Excerpt     string  `gorm:"type:text" json:"excerpt,omitempty"`
}

func (Event) TableName() string { return "extension_moderation_events" }

func Migrate(db *gorm.DB) error {
	if err := db.AutoMigrate(&Config{}, &State{}, &Event{}); err != nil {
		return err
	}
	data, err := common.Marshal(Defaults())
	if err != nil {
		return err
	}
	return db.Clauses(clause.OnConflict{DoNothing: true}).Create(&Config{ID: 1, Content: string(data), DigestKey: rand.Text()}).Error
}

func Load(db *gorm.DB) (Settings, error) {
	var row Config
	if err := db.First(&row, 1).Error; err != nil {
		return Settings{}, err
	}
	s, err := DecodeSettings([]byte(row.Content))
	s.Revision = row.Revision
	s.digestKey = row.DigestKey
	return s, err
}

func Save(db *gorm.DB, s Settings, actor int) (Settings, error) {
	if err := s.Validate(); err != nil {
		return s, err
	}
	data, err := common.Marshal(s)
	if err != nil || len(data) > 60000 {
		return s, ErrInvalid
	}
	res := db.Model(&Config{}).Where("id = 1 AND revision = ?", s.Revision).Updates(map[string]any{
		"content": string(data), "revision": s.Revision + 1, "actor": actor,
	})
	if res.Error != nil {
		return s, res.Error
	}
	if res.RowsAffected != 1 {
		return s, ErrConflict
	}
	s.Revision++
	return s, nil
}

type Job struct {
	Settings     Settings
	Event        Event
	Sample       Sample
	Started      int64
	Turn         int64
	BusinessBase string
	Expedited    bool
}

func KeyID(user, token int) string { return fmt.Sprintf("token:%d:%d", user, token) }
func (j Job) Restricted(db *gorm.DB, now int64) (int64, error) {
	e := j.Event
	if j.Settings.Mode != "enforce" || slices.Contains(j.Settings.Exempt, e.UserID) {
		return 0, nil
	}
	ids := []string{KeyID(e.UserID, e.TokenID)}
	if e.Reliable {
		ids = append(ids, e.Session)
	}
	var state State
	err := db.Where("id IN ? AND expires_at > ?", ids, now).Order("expires_at DESC").Limit(1).Find(&state).Error
	return state.ExpiresAt, err
}

// Serialize each turn with a write first. The sampling cursor is shared by all
// nodes, while the excerpt stays only in the node's bounded worker queue.
func (j *Job) Schedule(db *gorm.DB, now int64) (bool, error) {
	e, s := j.Event, j.Settings
	var due bool
	err := db.Transaction(func(tx *gorm.DB) error {
		state := State{
			ID: e.Session, UserID: e.UserID, TokenID: e.TokenID, Reliable: e.Reliable,
			Scope: "session", Requests: 1, NextCheck: int64(s.First), LastSeen: now,
		}
		// Advance the timestamp with the counter on active sessions. Leave
		// stale timestamps intact until the reset below, inside this transaction.
		upsert := clause.OnConflict{Columns: []clause.Column{{Name: "id"}}, DoUpdates: clause.Assignments(map[string]any{
			"requests":  gorm.Expr("extension_moderation_sessions.requests + 1"),
			"last_seen": gorm.Expr("CASE WHEN extension_moderation_sessions.last_seen > ? AND extension_moderation_sessions.last_seen < ? THEN ? ELSE extension_moderation_sessions.last_seen END", now-86400, now, now),
		})}
		if err := tx.Clauses(upsert).Create(&state).Error; err != nil {
			return err
		}
		if err := tx.Select("requests", "next_check", "interval", "last_seen").First(&state).Error; err != nil {
			return err
		}
		reset := state.LastSeen <= now-86400
		if reset {
			state.Requests = 1
			state.NextCheck = int64(s.First)
			state.Interval = 0
		}
		j.Turn = state.Requests
		j.Expedited = j.Sample.Priority || state.Interval == 0
		due = state.Requests >= state.NextCheck || j.Sample.Priority
		// Count tool continuations but leave the check due for the next user
		// message. Empty samples with parsing failures still get an audit record.
		if due && len(j.Sample.Segments) > 0 && !s.HasReviewInput(j.Sample) {
			due = false
		}
		if due {
			state.NextCheck = state.Requests + int64(s.First)
		}
		if reset {
			return tx.Model(&state).Updates(map[string]any{"requests": 1, "last_check": 0, "next_check": state.NextCheck, "interval": 0, "last_seen": now}).Error
		}
		if due {
			return tx.Model(&state).Update("next_check", state.NextCheck).Error
		}
		return nil
	})
	return due, err
}

// A discarded job must not move a newer cursor back or clear a hold.
func RetryNext(db *gorm.DB, jobs []Job) error {
	for batch := range slices.Chunk(jobs, 100) {
		query := db.Model(&State{})
		for _, j := range batch {
			query = query.Or("(id = ? AND last_check < ? AND next_check = ?)", j.Event.Session, j.Turn, j.Turn+int64(j.Settings.First))
		}
		if err := query.Update("next_check", gorm.Expr("requests + 1")).Error; err != nil {
			return err
		}
	}
	return nil
}

// A settings change and recording a decision are serialized, including on
// SQLite. Late work cannot reinstate a released hold or enforce a shadow hit.
func lockRevision(tx *gorm.DB, revision int64) error {
	if err := tx.Model(&Config{}).Where("id = 1").Update("revision", gorm.Expr("revision")).Error; err != nil {
		return err
	}
	var cfg Config
	if err := tx.Select("revision").First(&cfg, 1).Error; err != nil {
		return err
	}
	if cfg.Revision != revision {
		return ErrConflict
	}
	return nil
}

func (s Settings) ExcerptCutoff(now int64) int64 {
	return now - int64(min(s.Retention, s.ExcerptRetention))*86400
}

func (s Settings) keepExcerpt(e Event) bool {
	if !s.StoreExcerpts {
		return false
	}
	if e.Kind == "upstream" {
		return s.ExcerptUpstream
	}
	switch e.Verdict {
	case "unsafe":
		return s.ExcerptUnsafe
	case "uncertain":
		return s.ExcerptUncertain
	case "allow":
		return randv2.IntN(100) < s.AllowSamplePercent
	default:
		return s.ExcerptFailures && (s.External || e.Priority)
	}
}

type excerptSegment struct {
	requestcontent.Segment
	Matches []string `json:"matches,omitempty"`
}

// Replays decode plain Segments, keeping local keyword metadata out of the
// review prompt. Prioritize the current message, then optional context.
func (j Job) excerpt(source string) string {
	remaining := 4000
	var saved []excerptSegment
	omitted := false
	for _, label := range []string{"current", "system", "history"} {
		budget := remaining
		if label == "history" {
			budget = min(budget, 512)
		}
		start := len(saved)
		for _, segment := range slices.Backward(j.Sample.Segments) {
			if segment.Source != label {
				continue
			}
			if budget == 0 || label == "system" && source != "system" || label == "history" && (!j.Settings.ExcerptHistory || len(saved) == 0) {
				omitted = true
				break
			}
			size := utf8.RuneCountInString(segment.Text)
			if size > budget {
				segment.Text = string([]rune(segment.Text)[size-budget:])
				size = budget
				omitted = true
			}
			part := excerptSegment{Segment: segment}
			if terms := j.Sample.matches[label]; len(terms) > 0 {
				normalized := requestcontent.Normalize(segment.Text)
				for _, term := range terms {
					if strings.Contains(normalized, term) {
						part.Matches = append(part.Matches, term)
					}
				}
			}
			saved = append(saved, part)
			budget -= size
			remaining -= size
		}
		slices.Reverse(saved[start:])
	}
	if len(saved) == 0 {
		return ""
	}
	if omitted || len(saved) < len(j.Sample.Segments) {
		saved = append(saved, excerptSegment{Segment: requestcontent.Segment{Source: "omitted"}})
	}
	data, err := common.Marshal(saved)
	if err != nil || len(data) > 60000 {
		return ""
	}
	return string(data)
}

func (j Job) Record(db *gorm.DB, a Assessment, now int64) (Event, error) {
	e, s := j.Event, j.Settings
	e.Category, e.Verdict, e.Source, e.Severity, e.Confidence = a.Category, a.Verdict, a.Source, a.Severity, a.Confidence
	e.Priority, e.Urgent, e.Partial = j.Sample.Priority, j.Sample.Urgent, j.Sample.Partial
	e.Created, e.Started, e.Mode, e.Revision = now, j.Started, s.Mode, s.Revision
	e.Action = s.Action(a, e.Partial)
	if e.Kind == "upstream" {
		e.Action = "block_after"
	}
	if slices.Contains(s.Exempt, e.UserID) {
		e.Action = "exempt"
	}
	e.Excerpt, e.Evidence, e.Reason = "", "", ""
	if s.StoreReasons {
		e.Reason = requestcontent.Redact(strings.ReplaceAll(a.Reason, "\x00", ""))
	}
	if s.StoreEvidence {
		e.Evidence = requestcontent.Redact(strings.ReplaceAll(a.Evidence, "\x00", ""))
	}
	if s.keepExcerpt(e) {
		e.Excerpt = j.excerpt(a.Source)
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		if err := lockRevision(tx, s.Revision); err != nil {
			return err
		}
		duplicate := tx.Model(&Event{}).Where("fingerprint = ?", e.Fingerprint).Update("duplicates", gorm.Expr("duplicates + 1"))
		if duplicate.Error != nil {
			return duplicate.Error
		}
		if duplicate.RowsAffected > 0 {
			e.Action = "duplicate"
			return nil
		}
		// Synchronize with Schedule before reading or changing the cursor.
		if err := tx.Model(&State{}).Where("id = ?", e.Session).Update("requests", gorm.Expr("requests")).Error; err != nil {
			return err
		}
		var state State
		if err := tx.Where("id = ?", e.Session).Limit(1).Find(&state).Error; err != nil {
			return err
		}
		if state.ID == "" || state.ReleasedAt >= j.Started || (s.Mode == "enforce" && j.Started < state.ExpiresAt*int64(time.Second)) {
			e.Action = "observe"
		} else if e.Kind == "review" && j.Turn > state.LastCheck {
			if e.Action == "allow" || (!s.External && e.Verdict == "uninspected") {
				state.Interval = min(int64(s.MaxInterval), max(int64(s.Interval), 2*state.Interval))
			} else if e.Partial != "" && (e.Verdict == "allow" || e.Verdict == "uninspected") {
				// A persistent input limit should neither force review on every turn
				// nor earn the longer intervals reserved for complete reviews.
				state.Interval = int64(s.Interval)
			} else {
				state.Interval = 0
			}
			// A newer turn may have arrived while this review was running. Only
			// advance the sampling cursor, never restore an older count or hold.
			next := state.Interval
			if next == 0 {
				next = int64(s.First)
			}
			cursor := map[string]any{"last_check": j.Turn, "next_check": j.Turn + next, "interval": state.Interval}
			if err := tx.Model(&State{}).Where("id = ? AND last_check < ?", state.ID, j.Turn).Updates(cursor).Error; err != nil {
				return err
			}
		}
		if e.Action == "block" || e.Action == "block_after" {
			if err := j.decide(tx, &e, state, now); err != nil {
				return err
			}
		}
		alert := e.Scope != "" || e.Kind == "upstream" || s.Rules[e.Category].Alert
		acted := e.Action == "record" || e.Action == "block" || e.Action == "block_after"
		if s.Mode == "enforce" && acted && s.NotifyUser && s.WarnAfter > 0 && e.Scope == "" {
			var prior int64
			if err := tx.Model(&Event{}).Where("user_id = ? AND mode = ? AND created >= ? AND review <> ? AND action IN ?", e.UserID, "enforce", now-now%86400, "false_positive", []string{"record", "block", "block_after"}).Count(&prior).Error; err != nil {
				return err
			}
			e.WarnUser = prior+1 == int64(s.WarnAfter)
		}
		if s.Mode == "enforce" && acted && (s.NotifyAdmin && alert || s.NotifyUser && (e.Scope != "" || e.WarnUser)) {
			var sent int64
			if err := tx.Model(&Event{}).Where("user_id = ? AND created >= ? AND notified = ?", e.UserID, now-now%86400, true).Count(&sent).Error; err != nil {
				return err
			}
			e.Notified = sent < int64(s.DailyLimit)
		}
		if err := tx.Create(&e).Error; err != nil {
			return err
		}
		if e.Scope != "" && s.Mode == "enforce" {
			id := e.Session
			if e.Scope == "token" {
				id = KeyID(e.UserID, e.TokenID)
			}
			return tx.Model(&State{}).Where("id = ?", id).Updates(map[string]any{"expires_at": now + int64(s.HoldMinutes)*60, "cause": e.ID, "last_seen": now}).Error
		}
		return nil
	})
	return e, err
}

func (j Job) decide(tx *gorm.DB, e *Event, state State, now int64) error {
	s := j.Settings
	threshold, window := s.Threshold, s.WindowHours*3600
	if e.Action == "block" {
		threshold = 1
	}
	if e.Kind == "upstream" {
		threshold, window = s.Refusals, s.WindowMinutes*60
	}
	cutoff := now - int64(window)
	e.Counted = true
	query := tx.Model(&Event{}).Where("user_id = ? AND token_id = ? AND kind = ? AND revision = ? AND counted = ? AND created > ?", e.UserID, e.TokenID, e.Kind, s.Revision, true, cutoff)
	var count int64
	if e.Kind == "upstream" && e.TokenID > 0 {
		key := State{ID: KeyID(e.UserID, e.TokenID), UserID: e.UserID, TokenID: e.TokenID, Scope: "token", LastSeen: now}
		if err := tx.Where("id = ?", key.ID).FirstOrCreate(&key).Error; err != nil {
			return err
		}
		if key.ReleasedAt >= j.Started || (s.Mode == "enforce" && j.Started < key.ExpiresAt*int64(time.Second)) {
			e.Counted = false
			e.Action = "observe"
			return nil
		}
		keyCutoff := max(key.ReleasedAt, key.ExpiresAt*int64(time.Second))
		keyEvents := query.Session(&gorm.Session{}).Where("started > ?", keyCutoff)
		if err := keyEvents.Session(&gorm.Session{}).Count(&count).Error; err != nil {
			return err
		}
		if count+1 >= int64(s.KeyRefusals) {
			var otherSessions int64
			if err := keyEvents.Where("session <> ?", e.Session).Count(&otherSessions).Error; err != nil {
				return err
			}
			if otherSessions > 0 {
				e.Scope = "token"
				return nil
			}
		}
	}
	if !state.Reliable {
		if e.Action != "block" {
			e.Action = "record"
		}
		return nil
	}
	sessionCutoff := max(state.ReleasedAt, state.ExpiresAt*int64(time.Second))
	if err := query.Where("session = ? AND started > ?", state.ID, sessionCutoff).Count(&count).Error; err != nil {
		return err
	}
	if count+1 >= int64(threshold) {
		e.Scope = "session"
	}
	return nil
}

func Review(db *gorm.DB, id int64, action string, actor int, now time.Time) error {
	if id <= 0 || !slices.Contains([]string{"confirmed", "false_positive", "release"}, action) {
		return ErrInvalid
	}
	return db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&Config{}).Where("id = 1").Update("revision", gorm.Expr("revision")).Error; err != nil {
			return err
		}
		var e Event
		if err := tx.First(&e, id).Error; err != nil {
			return err
		}
		if action != "release" {
			if e.Review != "" {
				return ErrConflict
			}
			if err := tx.Model(&e).Updates(map[string]any{"review": action, "actor": actor, "counted": e.Counted && action != "false_positive"}).Error; err != nil {
				return err
			}
			if action == "confirmed" || e.Mode != "enforce" {
				return nil
			}
		}
		ids := []string{e.Session}
		if e.Kind == "upstream" {
			ids = append(ids, KeyID(e.UserID, e.TokenID))
		}
		unlock := tx.Model(&State{}).Where("id IN ?", ids)
		if action == "release" {
			unlock = unlock.Where("cause = ? AND expires_at > ?", id, now.Unix())
		} else {
			unlock = unlock.Where("cause = ?", id)
		}
		result := unlock.Updates(map[string]any{"expires_at": 0, "released_at": now.UnixNano(), "actor": actor, "cause": 0})
		if result.Error != nil {
			return result.Error
		}
		if action == "release" && result.RowsAffected == 0 {
			return ErrConflict
		}
		return nil
	})
}
