package service

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"html"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/sessionmoderation/engine"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/requestcontent"
	"github.com/QuantumNous/new-api/relaykit/dto"
)

type moderationQueue struct {
	mu        sync.Mutex
	pending   []engine.Job
	running   map[string]string
	revision  int64
	failures  int
	until     time.Time
	checked   int64
	blocked   int64
	allowed   int64
	failed    int64
	skipped   int64
	dropped   int64
	lastError string
	filtered  int64
}

var moderationWork = moderationQueue{running: map[string]string{}}

func ModerationStats() map[string]any {
	q := &moderationWork
	q.mu.Lock()
	defer q.mu.Unlock()
	return map[string]any{
		"filtered_outputs": q.filtered,
		"failures":         q.failures, "checked": q.checked, "allowed": q.allowed, "blocked_requests": q.blocked, "errors": q.failed, "skipped": q.skipped,
		"pending": len(q.pending), "running": len(q.running), "dropped": q.dropped, "last_error": q.lastError, "paused_until": max(0, q.until.Unix()),
	}
}

func (q *moderationQueue) configure(revision int64) {
	// Revision zero is reserved for a fresh installation. All active jobs
	// use a saved configuration with a positive revision.
	if revision != 0 && revision <= q.revision {
		return
	}
	q.dropped += int64(len(q.pending))
	q.pending = nil
	q.revision = revision
	q.failures = 0
	q.until = time.Time{}
	q.lastError = ""
}

func ResetModerationQueue(revision int64) {
	q := &moderationWork
	q.mu.Lock()
	defer q.mu.Unlock()
	q.configure(revision)
}

func retryModeration(jobs ...engine.Job) {
	if len(jobs) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := engine.RetryNext(model.DB.WithContext(ctx), jobs); err != nil {
		common.SysError("session moderation reschedule failed")
	}
}

func (q *moderationQueue) enqueue(j engine.Job) {
	q.mu.Lock()
	dropped := q.admit(j)
	q.dispatch()
	q.mu.Unlock()
	if dropped != nil {
		retryModeration(*dropped)
	}
}

func (q *moderationQueue) admit(j engine.Job) *engine.Job {
	q.configure(j.Settings.Revision)
	if j.Settings.Revision != q.revision {
		return nil
	}
	if time.Now().Before(q.until) {
		q.skipped++
		return &j
	}
	if fingerprint, busy := q.running[j.Event.Session]; busy && fingerprint == j.Event.Fingerprint {
		return nil
	}
	for i, old := range q.pending {
		if old.Event.Fingerprint == j.Event.Fingerprint {
			if j.Refused {
				q.pending[i] = j
			}
			return nil
		}
		if old.Refused || j.Refused || old.LocalRejection || j.LocalRejection {
			continue
		}
		if old.Event.Session == j.Event.Session {
			if old.Turn < j.Turn && (!old.Sample.Priority || j.Sample.Priority) && (!old.Sample.Urgent || j.Sample.Urgent) {
				j.Expedited = j.Expedited || old.Expedited
				q.pending[i] = j
			} else if old.Turn < j.Turn {
				q.skipped++
				return &j
			}
			return nil
		}
	}
	if len(q.pending) < j.Settings.Capacity {
		q.pending = append(q.pending, j)
		return nil
	}
	q.dropped++
	if j.Expedited {
		for i, old := range q.pending {
			if !old.Expedited || j.Refused && !old.Refused {
				q.pending[i] = j
				return &old
			}
		}
	}
	return &j
}

// Called under mu. Launch at most the configured number of workers, including
// synchronous requests, and never overlap two checks of the same session.
func (q *moderationQueue) dispatch() {
	for len(q.pending) > 0 && len(q.running) < q.pending[0].Settings.Workers {
		if time.Now().Before(q.until) {
			return
		}
		index := -1
		for i, j := range q.pending {
			if _, busy := q.running[j.Event.Session]; busy {
				continue
			}
			if j.Refused {
				index = i
				break
			}
			if index < 0 || j.Sample.Urgent && !q.pending[index].Sample.Urgent || j.Expedited && !q.pending[index].Expedited {
				index = i
			}
		}
		if index < 0 {
			return
		}
		j := q.pending[index]
		q.pending = slices.Delete(q.pending, index, index+1)
		q.running[j.Event.Session] = j.Event.Fingerprint
		go q.execute(context.Background(), j)
	}
}

func (q *moderationQueue) syncReview(ctx context.Context, j engine.Job) engine.Event {
	q.mu.Lock()
	q.configure(j.Settings.Revision)
	if _, busy := q.running[j.Event.Session]; q.revision != j.Settings.Revision || busy || len(q.running) >= j.Settings.Workers || time.Now().Before(q.until) {
		if j.Settings.RequireUrgent {
			q.skipped++
			q.mu.Unlock()
			// The gateway returns 503. Keep the reason visible by request ID
			// even when no worker was available to contact the reviewer.
			return recordModeration(j, engine.Assessment{Verdict: "reviewer_unavailable"})
		}
		q.mu.Unlock()
		q.enqueue(j)
		return engine.Event{}
	}
	q.running[j.Event.Session] = j.Event.Fingerprint
	q.mu.Unlock()
	return q.execute(ctx, j)
}

// Redis coordinates short-lived worker leases only. SQL remains authoritative
// for holds and sampling cursors even after Redis eviction or failover.
func moderationPauseKey(s engine.Settings) string {
	return "session_moderation:v1:pause:" + s.Digest("revision", fmt.Sprint(s.Revision))
}

func claimModeration(ctx context.Context, j engine.Job) (func(), bool) {
	client := common.RDB
	if !common.RedisEnabled || client == nil || !j.Settings.External {
		return nil, true
	}
	ctx, cancel := context.WithTimeout(ctx, 150*time.Millisecond)
	defer cancel()
	key := "session_moderation:v1:worker:" + j.Event.Session
	owner := rand.Text()
	const claim = `if redis.call('exists', KEYS[1]) == 1 then return 0 end
 if redis.call('set', KEYS[2],ARGV[1],'NX','EX',ARGV[2]) then return 1 end
 return 0`
	acquired, err := client.Eval(ctx, claim, []string{moderationPauseKey(j.Settings), key}, owner, j.Settings.Timeout+5).Int()
	if err != nil {
		return nil, true
	}
	if acquired == 0 {
		return nil, false
	}
	return func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 150*time.Millisecond)
		defer cancel()
		client.Eval(cleanup, `if redis.call('get',KEYS[1]) == ARGV[1] then return redis.call('del',KEYS[1]) end return 0`, []string{key}, owner)
	}, true
}

func (q *moderationQueue) finish(j engine.Job, verdict string) {
	q.mu.Lock()
	delete(q.running, j.Event.Session)
	var discarded []engine.Job
	var pause time.Duration
	if j.Settings.Revision == q.revision {
		switch verdict {
		case "invalid_review", "output_limit":
			q.failed++
			q.lastError = verdict
		case "reviewer_unavailable", "rate_limited":
			q.failed++
			q.failures++
			q.lastError = verdict
			delay := min(300, 5<<min(q.failures-1, 6))
			if verdict == "rate_limited" {
				delay = max(30, delay)
			}
			pause = time.Duration(delay) * time.Second
			q.until = time.Now().Add(pause)
			discarded, q.pending = q.pending, nil
			q.skipped += int64(len(discarded))
		case "allow", "unsafe", "uncertain":
			q.checked++
			if verdict == "allow" && j.Sample.Partial == "" {
				q.allowed++
			}
			// A concurrent success from before the failure cannot clear a pause.
			if !time.Now().Before(q.until) {
				q.failures, q.lastError, q.until = 0, "", time.Time{}
			}
		default:
			q.skipped++
		}
	}
	q.dispatch()
	q.mu.Unlock()
	if pause > 0 && common.RedisEnabled && common.RDB != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 150*time.Millisecond)
		defer cancel()
		common.RDB.Set(ctx, moderationPauseKey(j.Settings), verdict, pause)
	}
	retryModeration(discarded...)
}

// A test of an unrelated draft must never clear the live circuit breaker.
func ResumeModeration(ctx context.Context, draft engine.Settings) {
	saved, err := engine.Load(model.DB.WithContext(ctx))
	if err != nil || !saved.SamePolicy(draft) {
		return
	}
	q := &moderationWork
	q.mu.Lock()
	if q.revision == saved.Revision {
		q.failures, q.lastError, q.until = 0, "", time.Time{}
		q.dispatch()
	}
	q.mu.Unlock()
	if common.RedisEnabled && common.RDB != nil {
		common.RDB.Del(ctx, moderationPauseKey(saved))
	}
}

func (q *moderationQueue) execute(ctx context.Context, j engine.Job) (result engine.Event) {
	var verdict string
	defer func() {
		if recover() != nil {
			verdict = "reviewer_unavailable"
			common.SysError("session moderation worker failed")
		}
		q.finish(j, verdict)
	}()
	var cfg engine.Config
	if model.DB.WithContext(ctx).Select("revision").First(&cfg, 1).Error != nil || cfg.Revision != j.Settings.Revision {
		return result
	}
	release, ok := claimModeration(ctx, j)
	if !ok {
		if j.Synchronous() && j.Settings.RequireUrgent {
			return recordModeration(j, engine.Assessment{Verdict: "reviewer_unavailable"})
		}
		retryModeration(j)
		return result
	}
	if release != nil {
		defer release()
	}
	if j.Refused {
		var existing int64
		if err := model.DB.WithContext(ctx).Model(&engine.Event{}).Where("fingerprint = ?", j.Event.Fingerprint).Count(&existing).Error; err != nil {
			retryModeration(j)
			return result
		}
		if existing > 0 {
			return result
		}
	}
	a := RunModerationReview(ctx, &j)
	if ctx.Err() != nil {
		retryModeration(j)
		return result
	}
	verdict = a.Verdict
	return recordModeration(j, a)
}

func recordModeration(j engine.Job, a engine.Assessment) engine.Event {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	e, err := j.Record(model.DB.WithContext(ctx), a, time.Now().Unix())
	if err != nil {
		if !errors.Is(err, engine.ErrConflict) {
			common.SysError("session moderation event write failed")
		}
		return engine.Event{}
	}
	if e.Notified && e.ID > 0 {
		go notifyModeration(e, j.Settings)
	}
	return e
}

func notifyModeration(e engine.Event, s engine.Settings) {
	var cfg engine.Config
	if model.DB.Select("revision").First(&cfg, 1).Error != nil || cfg.Revision != s.Revision || s.Mode == "off" {
		return
	}
	if s.NotifyAdmin && (e.Scope != "" || e.Kind == "upstream" || s.Rules[e.Category].Alert) {
		adminMessage := func(lang string) (string, string) {
			key := i18n.MsgModerationAlert
			fields := map[string]any{
				"user": e.UserID, "channel": e.ChannelID, "event": e.ID,
				"category": i18n.Translate(lang, "moderation.category."+e.Category),
			}
			if e.Kind == "upstream" {
				key = i18n.MsgModerationUpstream
				fields["code"] = e.Verdict
				if e.Scope == "user" && s.Mode == "enforce" {
					key = i18n.MsgModerationAccount
					fields["minutes"] = s.HoldMinutes
				}
			} else if s.Mode == "shadow" {
				key = i18n.MsgModerationObservation
			}
			return i18n.Translate(lang, i18n.MsgModerationSubject), i18n.Translate(lang, key, fields)
		}
		if s.Mode == "shadow" {
			notifyAdmins("session_moderation", func(role int, setting dto.UserSetting) bool {
				return role == common.RoleRootUser && (setting.ChannelNotifyEnabled == nil || *setting.ChannelNotifyEnabled)
			}, adminMessage)
			return
		}
		NotifyChannelWatchers("session_moderation", adminMessage)
	}
	if s.Mode == "enforce" && s.NotifyUser && (e.Scope != "" || e.WarnUser) {
		user, err := model.GetUserById(e.UserID, false)
		if err != nil {
			return
		}
		settings := user.GetSetting()
		fields := map[string]any{
			"count": s.WarnAfter, "event": e.ID, "token": e.TokenID,
			"model": requestcontent.Redact(strings.Join(strings.Fields(e.Model), " ")),
			"time":  time.Unix(e.Created, 0).UTC().Format("2006-01-02 15:04 UTC"), "minutes": s.HoldMinutes,
			"category": i18n.Translate(settings.Language, "moderation.category."+e.Category),
		}
		var message string
		if e.WarnUser {
			message = i18n.Translate(settings.Language, i18n.MsgModerationWarning, fields)
		} else {
			key := i18n.MsgModerationHold
			if e.Scope == "user" {
				key = i18n.MsgModerationUserHold
			}
			message = i18n.Translate(settings.Language, key, fields)
			if s.BlockMessage != "" {
				message += " " + requestcontent.Redact(s.BlockMessage)
			}
		}
		if settings.NotifyType != dto.NotifyTypeBark && settings.NotifyType != dto.NotifyTypeGotify {
			message = html.EscapeString(message)
		}
		err = NotifyUser(user.Id, user.Email, settings, dto.NewNotify("session_moderation", i18n.Translate(settings.Language, i18n.MsgModerationSubject), message, nil))
		if err != nil {
			common.SysError("session moderation notification failed")
		}
	}
}
