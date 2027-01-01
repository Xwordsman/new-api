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
	// Freeze the decision window so later policy edits cannot change a review.
	Threshold  int    `json:"-"`
	ScoreSince int64  `json:"-"`
	ScoreAfter int64  `json:"-"`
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

// Sampling counts requests before the sampling decision, including tool turns.
// Keep only UTC day totals, never request bodies or user identifiers.
type Sampling struct {
	Day      int64 `gorm:"primaryKey;autoIncrement:false" json:"day"`
	Since    int64 `json:"since"`
	Requests int64 `json:"requests"`
	Inputs   int64 `json:"inputs"`
}

func (Sampling) TableName() string { return "extension_moderation_sampling" }

func (j Job) CountRequest(db *gorm.DB) error {
	now := j.Started / int64(time.Second)
	row := Sampling{Day: now - now%86400, Since: now, Requests: 1}
	for _, part := range j.Sample.Segments {
		if part.Source == "current" && strings.TrimSpace(part.Text) != "" {
			row.Inputs = 1
			break
		}
	}
	return db.Session(&gorm.Session{SkipDefaultTransaction: true}).Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "day"}},
		DoUpdates: clause.Assignments(map[string]any{
			"since":    gorm.Expr("CASE WHEN extension_moderation_sampling.since > ? THEN ? ELSE extension_moderation_sampling.since END", now, now),
			"requests": gorm.Expr("extension_moderation_sampling.requests + 1"),
			"inputs":   gorm.Expr("extension_moderation_sampling.inputs + ?", row.Inputs),
		}),
	}).Create(&row).Error
}

func Migrate(db *gorm.DB) error {
	if err := db.AutoMigrate(&Config{}, &State{}, &Event{}, &Sampling{}); err != nil {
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
	Settings       Settings
	Event          Event
	Sample         Sample
	Started        int64
	Turn           int64
	BusinessBase   string
	InputID        string
	ReplayID       string
	Expedited      bool
	LocalRejection bool
	Refused        bool
}

func (j Job) Synchronous() bool {
	s := j.Settings
	return s.External && s.Mode == "enforce" && s.SyncRisk && j.Sample.Urgent && j.Sample.Partial == "" && !j.Refused
}

func (e Event) HasVerdict() bool {
	return e.Verdict == "allow" || e.Verdict == "unsafe" || e.Verdict == "uncertain"
}

func KeyID(user, token int) string { return fmt.Sprintf("token:%d:%d", user, token) }
func userID(user int) string       { return fmt.Sprintf("user:%d", user) }

func (j *Job) Restricted(db *gorm.DB, now int64) (int64, error) {
	e := j.Event
	if j.Settings.Mode != "enforce" || slices.Contains(j.Settings.Exempt, e.UserID) {
		return 0, nil
	}
	ids := []string{KeyID(e.UserID, e.TokenID), userID(e.UserID)}
	if j.ReplayID != "" {
		ids = append(ids, j.ReplayID)
	}
	if e.Reliable {
		ids = append(ids, e.Session)
	} else if j.InputID != "" {
		ids = append(ids, j.InputID)
	}
	var state State
	err := db.Where("id IN ? AND expires_at > ?", ids, now).Order("expires_at DESC").Limit(1).Find(&state).Error
	j.Event.Scope = state.Scope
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
		var cursor struct {
			State
			RecentRisk bool
		}
		const fields = "id, requests, next_check, last_check, extension_moderation_sessions.interval, last_seen"
		read := tx.Model(&State{}).Where("id = ?", e.Session)
		if s.External {
			risk := tx.Model(&Event{}).Select("1").Where("user_id = ? AND token_id = ? AND created > ? AND revision = ? AND counted = ?", e.UserID, e.TokenID, now-int64(s.WindowMinutes)*60, s.Revision, true)
			read = read.Select(fields+", EXISTS (?) AS recent_risk", risk)
		} else {
			read = read.Select(fields)
		}
		if err := read.Take(&cursor).Error; err != nil {
			return err
		}
		state = cursor.State
		reset := state.LastSeen <= now-86400
		if reset {
			state.Requests = 1
			state.LastCheck = 0
			state.NextCheck = int64(s.First)
			state.Interval = 0
		}
		j.Turn = state.Requests
		j.Expedited = j.Sample.Priority || state.Interval == 0 || cursor.RecentRisk || j.LocalRejection
		// Recheck new user turns throughout the risk window, even in a long
		// conversation whose previous allow verdict set a large interval.
		due = state.Requests >= state.NextCheck || j.Sample.Priority || j.LocalRejection || cursor.RecentRisk
		if state.LastCheck == 0 {
			due = due || state.Requests == int64(s.First)
		} else if state.NextCheck == state.LastCheck+state.Interval {
			due = due || state.Requests-state.LastCheck >= int64(s.MaxInterval)
		}
		// Count distinct weak session starts per key. Never replace a key hold
		// or its release watermark when advancing the sampling counter.
		hasInput := s.HasReviewInput(j.Sample)
		if s.External && !e.Reliable && e.TokenID > 0 && state.Requests == 1 && hasInput && !j.LocalRejection {
			key := State{ID: KeyID(e.UserID, e.TokenID), Scope: "token", UserID: e.UserID, TokenID: e.TokenID, Requests: 1, LastSeen: now}
			if err := tx.Clauses(upsert).Create(&key).Error; err != nil {
				return err
			}
			if err := tx.Select("requests", "last_seen").First(&key).Error; err != nil {
				return err
			}
			if key.LastSeen <= now-86400 {
				key.Requests = 1
				if err := tx.Model(&key).Updates(map[string]any{"requests": 1, "last_seen": now}).Error; err != nil {
					return err
				}
			}
			due = due || key.Requests%int64(s.First) == 0
		}
		// Count tool continuations but leave the check due for the next user
		// message. Empty samples with parsing failures still get an audit record.
		previous := state.NextCheck
		if due && !hasInput && (len(j.Sample.Segments) > 0 || state.LastCheck > 0 && state.Interval == 0 && !j.Sample.Priority) {
			due = false
			state.NextCheck = min(state.Requests, state.NextCheck)
		} else if due {
			state.NextCheck = state.Requests + int64(s.First)
		}
		if reset {
			return tx.Model(&state).Updates(map[string]any{"requests": 1, "last_check": 0, "next_check": state.NextCheck, "interval": 0, "last_seen": now}).Error
		}
		if previous != state.NextCheck {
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
			if j.Refused {
				query = query.Or("(id = ? AND last_check < ? AND requests = ?)", j.Event.Session, j.Turn, j.Turn)
				continue
			}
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

// Count actual gateway denials separately from model findings and simulated
// holds. A retry of the same gateway request must not add another incident.
func (j Job) RecordDenial(db *gorm.DB, now int64) error {
	e := j.Event
	e.Fingerprint = j.Settings.Digest("denial:"+KeyID(e.UserID, e.TokenID), e.RequestID)
	e.Created, e.Started, e.Mode, e.Revision = now, j.Started, j.Settings.Mode, j.Settings.Revision
	e.Kind, e.Action, e.Verdict = "denied", "denied", "denied"
	// Exact retries inherit the upstream excerpt policy. Other existing
	// holds can cover unrelated prompts that never received a verdict.
	keep := j.Turn > 0 && j.Settings.ExcerptUnsafe
	if e.Scope == "replay" {
		keep = j.Settings.ExcerptUpstream
	}
	if keep && j.Settings.StoreExcerpts {
		e.Excerpt = j.excerpt("current")
	}
	return db.Clauses(clause.OnConflict{DoNothing: true}).Create(&e).Error
}

// Only complete payloads have a replay ID. A short hold stops client retry
// loops without counting those local denials towards any escalation.
func (j Job) holdReplay(tx *gorm.DB, e Event, now int64) error {
	if j.ReplayID == "" || e.Kind != "upstream" || e.Mode != "enforce" || !e.Counted || e.Scope != "" {
		return nil
	}
	hold := State{ID: j.ReplayID, Scope: "replay", UserID: e.UserID, TokenID: e.TokenID, Cause: e.ID, LastSeen: now, ExpiresAt: now + 60}
	return tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "id"}}, DoUpdates: clause.AssignmentColumns([]string{"cause", "last_seen", "expires_at"})}).Create(&hold).Error
}

func (j Job) Record(db *gorm.DB, a Assessment, now int64) (Event, error) {
	e, s := j.Event, j.Settings
	e.Category, e.Verdict, e.Source, e.Severity, e.Confidence = a.Category, a.Verdict, a.Source, a.Severity, a.Confidence
	e.Priority, e.Urgent, e.Partial = j.Sample.Priority, j.Sample.Urgent, j.Sample.Partial
	e.Created, e.Started, e.Mode, e.Revision = now, j.Started, s.Mode, s.Revision
	e.Action = s.Action(a, e.Partial)
	if e.Kind == "review" && j.Synchronous() && s.RequireUrgent && !e.HasVerdict() {
		// A transient failure must not consume the client's idempotency key.
		e.Fingerprint = s.Digest("failed:"+e.Fingerprint, e.RequestID)
	}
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
			if j.ReplayID != "" && e.Kind == "upstream" && s.Mode == "enforce" {
				var original Event
				if err := tx.Select("id", "user_id", "token_id", "kind", "mode", "counted", "scope").Where("fingerprint = ?", e.Fingerprint).Take(&original).Error; err != nil {
					return err
				}
				return j.holdReplay(tx, original, now)
			}
			if j.Synchronous() && e.Kind == "review" {
				var original Event
				if err := tx.Select("action", "counted", "verdict").Where("fingerprint = ?", e.Fingerprint).Take(&original).Error; err != nil {
					return err
				}
				e.Verdict = original.Verdict
				if original.Counted && original.Action == "block" {
					e.Action = "block"
				}
			}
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
			switch {
			case e.Action == "allow" || (!s.External && e.Verdict == "uninspected"):
				state.Interval = min(int64(s.MaxInterval), max(int64(s.Interval), 2*state.Interval))
			case e.Verdict == "allow":
				state.Interval = int64(min(5, s.Interval))
			case e.Verdict == "uncertain":
				state.Interval = int64(min(3, s.First, s.Interval))
			default:
				state.Interval = 0
			}
			// A newer turn may have arrived while this review was running. Only
			// advance the sampling cursor, never restore an older count or hold.
			next := state.Interval
			if next == 0 {
				next = 1
			}
			cursor := map[string]any{"last_check": j.Turn, "next_check": j.Turn + next, "interval": state.Interval}
			if err := tx.Model(&State{}).Where("id = ? AND last_check < ?", state.ID, j.Turn).Updates(cursor).Error; err != nil {
				return err
			}
		}
		if e.Action == "block" || e.Action == "block_after" {
			if err := j.decide(tx, &e, &state, now); err != nil {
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
		adminAlert := s.NotifyAdmin && alert && acted && (s.Mode == "shadow" || s.Mode == "enforce")
		userAlert := s.Mode == "enforce" && acted && s.NotifyUser && (e.Scope != "" || e.WarnUser)
		if adminAlert || userAlert {
			var sent int64
			notices := tx.Model(&Event{}).Where("user_id = ? AND mode = ? AND notified = ?", e.UserID, s.Mode, true)
			if err := notices.Session(&gorm.Session{}).Where("created >= ?", now-now%86400).Count(&sent).Error; err != nil {
				return err
			}
			e.Notified = sent < int64(s.DailyLimit)
			if e.Notified && !userAlert && (s.Mode == "shadow" || e.Kind == "upstream") {
				if err := notices.Where("category = ? AND scope = ? AND created > ?", e.Category, e.Scope, now-int64(s.WindowMinutes)*60).Count(&sent).Error; err != nil {
					return err
				}
				e.Notified = sent == 0
			}
		}
		if err := tx.Create(&e).Error; err != nil {
			return err
		}
		if err := j.holdReplay(tx, e, now); err != nil {
			return err
		}
		if e.Scope != "" && s.Mode == "enforce" {
			return tx.Model(&state).Updates(map[string]any{
				"expires_at": now + int64(s.HoldMinutes)*60, "cause": e.ID, "last_seen": now,
				"threshold": state.Threshold, "score_since": state.ScoreSince, "score_after": state.ScoreAfter,
			}).Error
		}
		return nil
	})
	return e, err
}

func (state *State) setWindow(threshold int, since int64) {
	state.Threshold = threshold
	state.ScoreSince = since
	state.ScoreAfter = max(state.ReleasedAt, state.ExpiresAt*int64(time.Second))
}

// Count the trigger once, plus the eligible events preceding it. Reuse the
// same predicate on appeal, even when the policy or the clock has moved on.
func (state State) meetsThreshold(tx *gorm.DB, trigger Event) (bool, error) {
	prior := tx.Model(&Event{}).Where("user_id = ? AND kind = ? AND revision = ? AND counted = ?", trigger.UserID, trigger.Kind, trigger.Revision, true).
		Where("created > ? AND started > ?", state.ScoreSince, state.ScoreAfter)
	if trigger.ID > 0 {
		prior = prior.Where("id < ?", trigger.ID)
	}
	if state.Scope == "user" {
		// Require repeated explicit refusals of the same class on each of
		// two distinct keys. An isolated refusal cannot restrict an account.
		var counts []struct {
			TokenID int
			Hits    int
		}
		err := prior.Where("token_id > 0 AND category = ?", trigger.Category).Select("token_id, COUNT(*) AS hits").Group("token_id").Scan(&counts).Error
		if err != nil {
			return false, err
		}
		current, other := 1, false
		for _, row := range counts {
			if row.TokenID == trigger.TokenID {
				current += row.Hits
			} else if row.Hits >= state.Threshold {
				other = true
			}
		}
		return other && current >= state.Threshold, nil
	}
	prior = prior.Where("token_id = ?", trigger.TokenID)
	if state.Scope != "token" {
		prior = prior.Where("session = ?", trigger.Session)
	}
	var count int64
	if err := prior.Session(&gorm.Session{}).Count(&count).Error; err != nil {
		return false, err
	}
	if count+1 < int64(state.Threshold) {
		return false, nil
	}
	if state.Scope != "token" {
		return true, nil
	}
	var others int64
	if err := prior.Session(&gorm.Session{}).Where("session <> ?", trigger.Session).Count(&others).Error; err != nil {
		return false, err
	}
	if others > 0 {
		return true, nil
	}
	// A single weak session can only escalate on repeated explicit upstream
	// security signals. Generic content filters alone do not meet this rule.
	securityCategories := []string{"attack", "cyber", "bio"}
	if trigger.Reliable || !slices.Contains(securityCategories, trigger.Category) {
		return false, nil
	}
	if err := prior.Where("category IN ?", securityCategories).Count(&count).Error; err != nil {
		return false, err
	}
	return count+1 >= int64(state.Threshold), nil
}

func (j Job) decide(tx *gorm.DB, e *Event, state *State, now int64) error {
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
	if e.Kind == "upstream" && e.TokenID > 0 {
		key := State{ID: KeyID(e.UserID, e.TokenID), UserID: e.UserID, TokenID: e.TokenID, Scope: "token", LastSeen: now}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&key).Error; err != nil {
			return err
		}
		if err := tx.First(&key).Error; err != nil {
			return err
		}
		if key.ReleasedAt >= j.Started || (s.Mode == "enforce" && j.Started < key.ExpiresAt*int64(time.Second)) {
			e.Counted = false
			e.Action = "observe"
			return nil
		}
		if e.Category == "cyber" || e.Category == "bio" {
			var account State
			id := userID(e.UserID)
			if err := tx.Where("id = ?", id).Limit(1).Find(&account).Error; err != nil {
				return err
			}
			if account.ReleasedAt >= j.Started || (s.Mode == "enforce" && j.Started < account.ExpiresAt*int64(time.Second)) {
				e.Counted, e.Action = false, "observe"
				return nil
			}
			account.ID, account.UserID, account.Scope, account.LastSeen = id, e.UserID, "user", now
			account.setWindow(max(2, (s.KeyRefusals+1)/2), cutoff)
			met, err := account.meetsThreshold(tx, *e)
			if err != nil {
				return err
			}
			if met {
				if s.Mode == "enforce" {
					if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&account).Error; err != nil {
						return err
					}
				}
				*state, e.Scope = account, "user"
				return nil
			}
		}
		key.setWindow(s.KeyRefusals, cutoff)
		met, err := key.meetsThreshold(tx, *e)
		if err != nil {
			return err
		}
		if met {
			e.Scope = "token"
			*state = key
			return nil
		}
	}
	if !state.Reliable && e.Kind == "review" && e.Source == "current" && j.InputID != "" && (e.Action == "block_after" || !j.Synchronous()) {
		// The sampling cursor remains on the weak session. Restriction scores
		// and appeals belong only to this exact input on this user's API key.
		input := State{ID: j.InputID, UserID: e.UserID, TokenID: e.TokenID, Scope: "input", LastSeen: now}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&input).Error; err != nil {
			return err
		}
		if err := tx.First(&input).Error; err != nil {
			return err
		}
		e.Session = input.ID
		if input.ReleasedAt >= j.Started || s.Mode == "enforce" && j.Started < input.ExpiresAt*int64(time.Second) {
			e.Counted, e.Action = false, "observe"
			return nil
		}
		*state = input
	} else if !state.Reliable {
		if e.Action != "block" {
			e.Action = "record"
		}
		return nil
	}
	state.setWindow(threshold, cutoff)
	met, err := state.meetsThreshold(tx, *e)
	if err != nil {
		return err
	}
	if met {
		e.Scope = state.Scope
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
		if e.Kind == "denied" {
			return ErrInvalid
		}
		counted := e.Counted
		if action != "release" {
			if e.Review != "" {
				return ErrConflict
			}
			if err := tx.Model(&e).Updates(map[string]any{"review": action, "actor": actor, "counted": e.Counted && action != "false_positive"}).Error; err != nil {
				return err
			}
			if action == "confirmed" || e.Mode != "enforce" || !counted {
				return nil
			}
		}
		ids := []string{e.Session}
		if e.Kind == "upstream" {
			ids = append(ids, KeyID(e.UserID, e.TokenID), userID(e.UserID))
		}
		unlock := tx.Model(&State{}).Where("expires_at > ? AND (id IN ? OR (scope = ? AND cause = ? AND user_id = ?))", now.Unix(), ids, "replay", id, e.UserID)
		if action == "release" {
			unlock = unlock.Where("cause = ?", id)
		} else {
			var holds []State
			if err := unlock.Session(&gorm.Session{}).Find(&holds).Error; err != nil {
				return err
			}
			var release []string
			for _, hold := range holds {
				if hold.Cause == id {
					release = append(release, hold.ID)
					continue
				}
				if hold.Cause < id || e.Created <= hold.ScoreSince || e.Started <= hold.ScoreAfter {
					continue
				}
				var trigger Event
				if err := tx.First(&trigger, hold.Cause).Error; err != nil {
					return err
				}
				if trigger.Kind != e.Kind || trigger.Revision != e.Revision || trigger.Action == "block" {
					continue
				}
				if hold.Threshold == 0 {
					// Pre-upgrade holds have no snapshot. Only the original policy
					// revision is authoritative for those thresholds.
					s, err := Load(tx)
					if err != nil {
						return err
					}
					if s.Revision != trigger.Revision {
						continue
					}
					hold.ScoreAfter = hold.ReleasedAt
					hold.Threshold, hold.ScoreSince = s.Threshold, trigger.Created-int64(s.WindowHours)*3600
					if trigger.Kind == "upstream" {
						hold.Threshold, hold.ScoreSince = s.Refusals, trigger.Created-int64(s.WindowMinutes)*60
						if hold.Scope == "token" {
							hold.Threshold = s.KeyRefusals
						}
					}
				}
				met, err := hold.meetsThreshold(tx, trigger)
				if err != nil {
					return err
				}
				if !met {
					release = append(release, hold.ID)
				}
			}
			if len(release) == 0 {
				return nil
			}
			unlock = unlock.Where("id IN ?", release)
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
