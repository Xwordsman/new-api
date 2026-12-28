package service

import (
	"context"
	"errors"
	"slices"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/sessionmoderation/engine"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
)

type moderationQueue struct {
	mu        sync.Mutex
	pending   []engine.Job
	running   map[string]bool
	revision  int64
	failures  int
	until     time.Time
	timer     *time.Timer
	dropped   int64
	lastError string
}

var moderationWork = moderationQueue{running: map[string]bool{}}

func ModerationStats() map[string]any {
	q := &moderationWork
	q.mu.Lock()
	defer q.mu.Unlock()
	return map[string]any{"pending": len(q.pending), "running": len(q.running), "dropped": q.dropped, "last_error": q.lastError, "paused_until": max(0, q.until.Unix())}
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
	if q.timer != nil {
		q.timer.Stop()
		q.timer = nil
	}
}

func ResetModerationQueue(revision int64) {
	q := &moderationWork
	q.mu.Lock()
	defer q.mu.Unlock()
	q.configure(revision)
}

func (q *moderationQueue) enqueue(j engine.Job) {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.configure(j.Settings.Revision)
	if j.Settings.Revision != q.revision {
		return
	}
	for i, old := range q.pending {
		if old.Event.Session == j.Event.Session {
			if old.Turn < j.Turn && (!old.Sample.Priority || j.Sample.Priority) && (!old.Sample.Urgent || j.Sample.Urgent) {
				q.pending[i] = j
			}
			return
		}
	}
	if len(q.pending) >= j.Settings.Capacity {
		q.dropped++
		if j.Sample.Priority {
			for i, old := range q.pending {
				if !old.Sample.Priority {
					q.pending[i] = j
					break
				}
			}
		}
		return
	}
	q.pending = append(q.pending, j)
	q.dispatch()
}

// Called under mu. Launch at most the configured number of workers, including
// synchronous requests, and never overlap two checks of the same session.
func (q *moderationQueue) dispatch() {
	for len(q.pending) > 0 && len(q.running) < q.pending[0].Settings.Workers {
		if delay := time.Until(q.until); delay > 0 {
			if q.timer == nil {
				q.timer = time.AfterFunc(delay, func() {
					q.mu.Lock()
					defer q.mu.Unlock()
					q.timer = nil
					q.dispatch()
				})
			}
			return
		}
		index := -1
		for i, j := range q.pending {
			if q.running[j.Event.Session] {
				continue
			}
			if j.Sample.Urgent {
				index = i
				break
			}
			if index < 0 || (j.Sample.Priority && !q.pending[index].Sample.Priority) {
				index = i
			}
		}
		if index < 0 {
			return
		}
		j := q.pending[index]
		q.pending = slices.Delete(q.pending, index, index+1)
		q.running[j.Event.Session] = true
		go q.execute(context.Background(), j)
	}
}

func (q *moderationQueue) syncReview(ctx context.Context, j engine.Job) engine.Event {
	q.mu.Lock()
	q.configure(j.Settings.Revision)
	if q.revision != j.Settings.Revision || q.running[j.Event.Session] || len(q.running) >= j.Settings.Workers || time.Now().Before(q.until) {
		q.mu.Unlock()
		q.enqueue(j)
		return engine.Event{}
	}
	q.running[j.Event.Session] = true
	q.mu.Unlock()
	return q.execute(ctx, j)
}

func (q *moderationQueue) execute(ctx context.Context, j engine.Job) (result engine.Event) {
	var verdict string
	defer func() {
		if recover() != nil {
			verdict = "reviewer_unavailable"
			common.SysError("session moderation worker failed")
		}
		q.mu.Lock()
		defer q.mu.Unlock()
		delete(q.running, j.Event.Session)
		if j.Settings.Revision == q.revision {
			switch verdict {
			case "invalid_review", "reviewer_unavailable", "rate_limited":
				q.failures++
				q.lastError = verdict
				delay := min(300, 5<<min(q.failures-1, 6))
				if verdict == "rate_limited" {
					delay = max(30, delay)
				}
				q.until = time.Now().Add(time.Duration(delay) * time.Second)
			case "allow", "unsafe", "uncertain":
				if time.Now().After(q.until) {
					q.failures = 0
					q.lastError = ""
					q.until = time.Time{}
				}
			}
		}
		q.dispatch()
	}()
	var cfg engine.Config
	if model.DB.WithContext(ctx).Select("revision").First(&cfg, 1).Error != nil || cfg.Revision != j.Settings.Revision {
		return result
	}
	a := RunModerationReview(ctx, &j)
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
	if model.DB.Select("revision").First(&cfg, 1).Error != nil || cfg.Revision != s.Revision || s.Mode != "enforce" {
		return
	}
	if s.NotifyAdmin {
		NotifyChannelWatchers("session_moderation", func(lang string) (string, string) {
			return i18n.Translate(lang, "moderation.subject"), i18n.Translate(lang, "moderation.alert", map[string]any{"user": e.UserID, "channel": e.ChannelID, "event": e.ID})
		})
	}
	if s.NotifyUser && e.Scope != "" {
		user, err := model.GetUserById(e.UserID, false)
		if err != nil {
			return
		}
		settings := user.GetSetting()
		err = NotifyUser(user.Id, user.Email, settings, dto.NewNotify("session_moderation", i18n.Translate(settings.Language, "moderation.subject"), i18n.Translate(settings.Language, "moderation.restricted"), nil))
		if err != nil {
			common.SysError("session moderation notification failed")
		}
	}
}
