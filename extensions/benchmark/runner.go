package benchmark

import (
	"context"
	"errors"
	"math/rand/v2"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const taskType = "extension_benchmark"
const regenerationTaskType = "extension_benchmark_regenerate"
const maxOutputBytes = 512 << 10

// ProbeExecutor is supplied by the gateway so probes share the existing
// provider adapters, model mapping and channel parameter overrides.
type ProbeExecutor func(ctx context.Context, group, model, prompt string, maxTokens int, protocol string) (ProbeResult, error)

type ProbeResult struct {
	Output       string
	Truncated    bool
	ChannelID    int
	Protocol     string
	CachedTokens *int
	Quota        *int
	TTFTMS       *int64
	InputTokens  int
	OutputTokens int
}

type taskHandler struct{ execute ProbeExecutor }
type taskPayload struct {
	Group string `json:"group"`
}

func RegisterTasks(execute ProbeExecutor) {
	service.RegisterSystemTaskHandler(taskHandler{execute: execute})
	service.RegisterSystemTaskHandler(regenerationHandler{execute: execute})
}
func (taskHandler) Type() string { return taskType }
func (taskHandler) Enabled() bool {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	db := model.DB.WithContext(ctx)
	s, _, err := getSettings(db)
	if err != nil {
		common.SysError("benchmark scheduler: " + err.Error())
		return false
	}
	groups, err := scheduledGroups(db, s, time.Now().Unix(), "")
	if err != nil {
		common.SysError("benchmark scheduler: " + err.Error())
		return false
	}
	if len(groups) > 0 {
		return true
	}
	// Housekeeping must also run when checks are disabled or all groups are
	// waiting for their next interval. It never sends an upstream request.
	var pending int64
	err = db.Model(&Run{}).Where("created_at < ? OR status = ?", time.Now().Unix()-int64(s.RetentionDays)*86400, "running").Count(&pending).Error
	if err != nil {
		common.SysError("benchmark scheduler: " + err.Error())
	}
	if err != nil || pending > 0 || !s.Enabled {
		return err == nil && pending > 0
	}
	var candidate Run
	result := ungradedSVGs(db).Select("id").Limit(1).Find(&candidate)
	if result.Error != nil {
		common.SysError("benchmark scheduler: " + result.Error.Error())
	}
	return result.RowsAffected > 0
}
func (taskHandler) Interval() time.Duration { return 15 * time.Second }
func (taskHandler) NewPayload() any         { return taskPayload{} }

// Schedule from the configured instant, falling back to the local wall clock.
// Allow one minute for the task poll. Skip missed slots without accumulating drift.
func nextAutomaticAt(lastAutoAt, interval, now, startAt int64) int64 {
	if startAt == 0 {
		_, offset := time.Unix(now, 0).In(time.Local).Zone()
		startAt = -int64(offset)
	}
	if now < startAt {
		return startAt
	}
	slot := now - (now-startAt)%interval
	if lastAutoAt >= slot {
		return slot + (1+(lastAutoAt-slot)/interval)*interval
	}
	if now-slot < 60 {
		return slot
	}
	return slot + interval
}

// scheduledGroups respects each group's clock-aligned interval independently.
// Manual checks neither postpone nor accelerate the automatic schedule.
func scheduledGroups(db *gorm.DB, s Settings, now int64, manualGroup string) ([]GroupSettings, error) {
	groups := make([]GroupSettings, 0)
	if !s.Enabled {
		return groups, nil
	}
	for _, g := range s.Groups {
		if g.Enabled && (manualGroup == "" || manualGroup == g.Group) {
			groups = append(groups, g)
		}
	}
	if manualGroup != "" || len(groups) == 0 {
		return groups, nil
	}
	var latest []GroupState
	if err := db.Find(&latest).Error; err != nil {
		return nil, err
	}
	lastRun := make(map[string]int64, len(latest))
	for _, r := range latest {
		lastRun[r.GroupName] = r.LastAutoAt
	}
	due := make([]GroupSettings, 0, len(groups))
	for _, g := range groups {
		if nextAutomaticAt(lastRun[g.Group], g.interval(s), now, s.StartAt) <= now {
			due = append(due, g)
		}
	}
	return due, nil
}

// Assign one shuffled pool per dispatch. If there are more SVG checks than
// distinct prompts, exhaust each pool before drawing from a fresh permutation.
func assignSVGPrompts(groups []GroupSettings, prompts []SVGPrompt) map[string]SVGPrompt {
	pool := make([]SVGPrompt, 0, len(prompts))
	seen := make(map[string]bool, len(prompts))
	for _, p := range prompts {
		p.Prompt = strings.TrimSpace(p.Prompt)
		if !p.Enabled || p.Prompt == "" || seen[p.Prompt] {
			continue
		}
		seen[p.Prompt] = true
		pool = append(pool, p)
	}
	if len(pool) == 0 {
		return nil
	}
	assigned := make(map[string]SVGPrompt, len(groups))
	var remaining []int
	for _, g := range groups {
		if !g.SVGEnabled {
			continue
		}
		if len(remaining) == 0 {
			remaining = rand.Perm(len(pool))
		}
		assigned[g.Group] = pool[remaining[0]]
		remaining = remaining[1:]
	}
	return assigned
}

func (h taskHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	err := h.run(ctx, model.DB, task, time.Now().Unix())
	status := model.SystemTaskStatusSucceeded
	message := ""
	if err != nil {
		status = model.SystemTaskStatusFailed
		message = "Benchmark task could not complete"
		common.SysError("benchmark task: " + err.Error())
	}
	if err := model.FinishSystemTask(task.TaskID, runnerID, status, nil, message); err != nil {
		common.SysError("benchmark task finish: " + err.Error())
	}
}

func (h taskHandler) run(ctx context.Context, db *gorm.DB, task *model.SystemTask, now int64) error {
	// Automatic and manual tasks have independent leases. Keep a live manual
	// result intact; clean up only abandoned tasks after cancellation/restart.
	activeManual := db.Model(&model.SystemTask{}).Select("task_id").Where("type = ? AND status IN ?", regenerationTaskType, []model.SystemTaskStatus{model.SystemTaskStatusPending, model.SystemTaskStatusRunning})
	if err := db.WithContext(ctx).Model(&Run{}).Where("status = ? AND (source_run_id IS NULL OR source_run_id = 0 OR task_id NOT IN (?))", "running", activeManual).Updates(map[string]any{
		"status": "interrupted", "error_code": "interrupted", "finished_at": now,
	}).Error; err != nil {
		return err
	}
	s, _, err := getSettings(db.WithContext(ctx))
	if err != nil {
		return err
	}
	if err := db.WithContext(ctx).Where("created_at < ? AND status <> ?", now-int64(s.RetentionDays)*86400, "running").Delete(&Run{}).Error; err != nil {
		return err
	}
	if !s.Enabled {
		return nil
	}
	var payload taskPayload
	if task.Payload != "" && common.UnmarshalJsonStr(task.Payload, &payload) != nil {
		return errInvalid
	}
	groups, err := scheduledGroups(db.WithContext(ctx), s, now, payload.Group)
	if err != nil {
		return err
	}
	if len(groups) == 0 && payload.Group == "" {
		return gradeSavedSVGs(db.WithContext(ctx))
	}
	svgPrompts := assignSVGPrompts(groups, s.SVGPrompts)
	jobs := make([]Run, 0, len(groups)+len(svgPrompts))
	states := make([]GroupState, 0, len(groups))
	for _, g := range groups {
		prompt, hasSVG := svgPrompts[g.Group]
		if !g.CandyEnabled && !hasSVG {
			continue
		}
		var state GroupState
		if err := db.WithContext(ctx).Where("group_name = ?", g.Group).Take(&state).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		state.GroupName = g.Group
		base := Run{GroupName: g.Group, Model: g.Model, Status: "running", CreatedAt: now, TaskID: task.TaskID, Manual: payload.Group != ""}
		base.Protocol = g.protocol(s)
		if base.Protocol == ProtocolAlternate {
			base.Protocol = ProtocolChat
			if state.LastAlternate == ProtocolChat {
				base.Protocol = ProtocolResponses
			}
			if !base.Manual {
				state.LastAlternate = base.Protocol
			}
		}
		if g.CandyEnabled {
			r := base
			r.Kind, r.Prompt, r.Expected = "candy", s.CandyPrompt, s.CandyAnswer
			jobs = append(jobs, r)
		}
		if hasSVG {
			state.SVGSequence++
			r := base
			r.Kind, r.PromptName, r.Prompt = "svg", prompt.Name, prompt.Prompt
			jobs = append(jobs, r)
		}
		if payload.Group == "" {
			state.LastAutoAt = now
		}
		states = append(states, state)
	}
	if len(jobs) == 0 {
		return nil
	}
	// Commit the whole draw together so a retry cannot split a slot into
	// independently shuffled batches after a partial write.
	if err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.CreateInBatches(&jobs, 20).Error; err != nil {
			return err
		}
		return tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "group_name"}},
			DoUpdates: clause.AssignmentColumns([]string{"last_auto_at", "svg_sequence", "last_alternate"}),
		}).Create(&states).Error
	}); err != nil {
		return err
	}
	// Four bounded workers avoid head-of-line blocking across groups while
	// keeping platform probe traffic predictable (no retries on a bad answer).
	queue := make(chan Run, len(jobs))
	for _, job := range jobs {
		queue <- job
	}
	close(queue)
	var wg sync.WaitGroup
	var workerErr error
	var errMu sync.Mutex
	for range min(4, len(jobs)) {
		wg.Go(func() {
			defer func() {
				if recover() != nil {
					errMu.Lock()
					workerErr = errors.Join(workerErr, errors.New("benchmark worker interrupted"))
					errMu.Unlock()
				}
			}()
			for job := range queue {
				if ctx.Err() != nil {
					return
				}
				if err := h.probe(ctx, db, s, job); err != nil {
					errMu.Lock()
					workerErr = errors.Join(workerErr, err)
					errMu.Unlock()
				}
			}
		})
	}
	wg.Wait()
	writeCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cleanupErr := db.WithContext(writeCtx).Model(&Run{}).Where("task_id = ? AND status = ?", task.TaskID, "running").Updates(map[string]any{
		"status": "interrupted", "error_code": "interrupted", "finished_at": time.Now().Unix(),
	}).Error
	return errors.Join(workerErr, ctx.Err(), cleanupErr)
}

// regenerationHandler is deliberately not scheduled. Its task type has its
// own lease so a slow manual result never delays a clock-aligned batch.
type regenerationHandler struct{ execute ProbeExecutor }

func (regenerationHandler) Type() string { return regenerationTaskType }

func (h regenerationHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	err := h.run(ctx, model.DB, task)
	status, message := model.SystemTaskStatusSucceeded, ""
	if err != nil {
		status, message = model.SystemTaskStatusFailed, "Benchmark task could not complete"
		common.SysError("benchmark regeneration: " + err.Error())
	}
	if err := model.FinishSystemTask(task.TaskID, runnerID, status, nil, message); err != nil {
		common.SysError("benchmark regeneration finish: " + err.Error())
	}
}

func (h regenerationHandler) run(ctx context.Context, db *gorm.DB, task *model.SystemTask) (err error) {
	defer func() {
		if recover() != nil {
			err = errors.Join(err, errors.New("benchmark regeneration interrupted"))
		}
		writeCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		cleanupErr := db.WithContext(writeCtx).Model(&Run{}).Where("task_id = ? AND status = ?", task.TaskID, "running").Updates(map[string]any{
			"status": "interrupted", "error_code": "interrupted", "finished_at": time.Now().Unix(),
		}).Error
		err = errors.Join(err, cleanupErr)
	}()
	var run Run
	if err := db.WithContext(ctx).Where("task_id = ? AND manual = ? AND source_run_id > 0 AND status = ?", task.TaskID, true, "running").Take(&run).Error; err != nil {
		return err
	}
	s, _, err := getSettings(db.WithContext(ctx))
	if err != nil {
		return err
	}
	if !regenerationEnabled(s, run) {
		return db.WithContext(ctx).Model(&Run{}).Where("id = ? AND status = ?", run.ID, "running").Updates(map[string]any{"status": "interrupted", "error_code": "interrupted", "finished_at": time.Now().Unix()}).Error
	}
	return errors.Join((taskHandler{execute: h.execute}).probe(ctx, db, s, run), ctx.Err())
}

func regenerationEnabled(s Settings, run Run) bool {
	if !s.Enabled || run.Origin != "" {
		return false
	}
	for _, g := range s.Groups {
		if g.Group == run.GroupName && g.Enabled {
			return run.Kind == "candy" && g.CandyEnabled || run.Kind == "svg" && g.SVGEnabled
		}
	}
	return false
}

func (h taskHandler) probe(ctx context.Context, db *gorm.DB, s Settings, run Run) error {
	maxTokens := s.CandyMaxTokens
	if run.Kind == "svg" {
		maxTokens = s.SVGMaxTokens
	}
	probeCtx, cancel := context.WithTimeout(ctx, time.Duration(s.TimeoutSeconds)*time.Second)
	defer cancel()
	start := time.Now()
	result, err := h.execute(probeCtx, run.GroupName, run.Model, run.Prompt, maxTokens, run.Protocol)
	grade := evaluate(run, result, err)
	if errors.Is(probeCtx.Err(), context.DeadlineExceeded) {
		grade = evaluation{status: "timeout", code: "timeout"}
	}
	if ctx.Err() != nil {
		grade = evaluation{status: "interrupted", code: "interrupted"}
	}
	if len(result.Output) > maxOutputBytes {
		result.Output = ""
	}
	// A canceled lease must still persist the interruption. Never retain raw
	// network errors: provider URLs/credentials can occur in their messages.
	writeCtx, writeCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer writeCancel()
	return db.WithContext(writeCtx).Model(&Run{}).Where("id = ? AND status = ? AND task_id = ?", run.ID, "running", run.TaskID).Updates(map[string]any{
		"status": grade.status, "error_code": grade.code, "output": result.Output, "channel_id": result.ChannelID,
		"quality": grade.quality, "quality_reason": grade.reason,
		"input_tokens": result.InputTokens, "output_tokens": result.OutputTokens,
		"protocol": result.Protocol, "cached_tokens": result.CachedTokens, "quota": result.Quota, "ttft_ms": result.TTFTMS,
		"latency_ms": time.Since(start).Milliseconds(), "finished_at": time.Now().Unix(),
	}).Error
}

type evaluation struct {
	status, code    string
	quality, reason string
}

func evaluate(run Run, result ProbeResult, err error) evaluation {
	switch {
	case err != nil:
		return evaluation{status: "request_failed", code: "request_failed"}
	case len(result.Output) > maxOutputBytes:
		return evaluation{status: "invalid", code: "output_too_large"}
	case result.Truncated:
		return evaluation{status: "truncated", code: "truncated"}
	case run.Kind == "candy":
		if strings.TrimSpace(result.Output) == strings.TrimSpace(run.Expected) {
			return evaluation{status: "passed"}
		}
		return evaluation{status: "wrong_answer", code: "wrong_answer"}
	default:
		return evaluateSVG(run.Prompt, result.Output)
	}
}

func ungradedSVGs(db *gorm.DB) *gorm.DB {
	return localRuns(db).Model(&Run{}).Where("kind = ? AND status = ? AND COALESCE(quality, '') = '' AND COALESCE(reviewed_at, 0) = 0 AND COALESCE(reviewed_by, 0) = 0", "svg", "passed")
}

// Backfill only during idle polls. Recheck eligibility on write so that a
// concurrent administrator review (including a reset) always wins.
func gradeSavedSVGs(db *gorm.DB) error {
	var rows []Run
	if err := ungradedSVGs(db).Select("id", "prompt", "output").Order("id DESC").Limit(10).Find(&rows).Error; err != nil {
		return err
	}
	for _, row := range rows {
		grade := evaluateSVG(row.Prompt, string(row.Output))
		if grade.status != "passed" {
			grade.quality, grade.reason = "abnormal", "invalid_svg"
		}
		if err := ungradedSVGs(db).Where("id = ?", row.ID).Updates(map[string]any{
			"quality": grade.quality, "quality_reason": grade.reason,
		}).Error; err != nil {
			return err
		}
	}
	return nil
}
