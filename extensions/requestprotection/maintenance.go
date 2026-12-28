package requestprotection

import (
	"context"
	"errors"
	"fmt"
	"html"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/requestprotection/policy"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const taskType = "extension-request-protection"

type taskHandler struct{}

func RegisterTasks()                        { service.RegisterSystemTaskHandler(taskHandler{}) }
func (taskHandler) Type() string            { return taskType }
func (taskHandler) Interval() time.Duration { return time.Minute }
func (taskHandler) NewPayload() any         { return struct{}{} }
func (taskHandler) Enabled() bool           { return true }
func (taskHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	err := Maintain(model.DB.WithContext(ctx), time.Now().Unix())
	status, message := model.SystemTaskStatusSucceeded, ""
	if err != nil {
		status, message = model.SystemTaskStatusFailed, "Request protection is temporarily unavailable"
		common.SysError("request protection maintenance: " + err.Error())
	}
	if err := model.FinishSystemTask(task.TaskID, runnerID, status, nil, message); err != nil {
		common.SysError("request protection task finish: " + err.Error())
	}
}

func Maintain(db *gorm.DB, now int64) error {
	if err := db.Where("review = ? AND created_at <= ?", policy.RoutineReview, now-policy.RoutineRetentionSeconds).Delete(&policy.Event{}).Error; err != nil {
		return err
	}
	s, err := policy.GetSettings(db)
	if err != nil {
		return err
	}
	cutoff := now - int64(s.RetentionDays)*86400
	// A manual hold protects its own trigger. A scored hold also needs the
	// matching evidence in its original window for false-positive reviews.
	active := db.Model(&policy.Subject{}).Select("1").Where("expires_at > ?", now)
	evidence := active.Session(&gorm.Session{}).Where(`cause_event_id = extension_request_events.id OR (
 threshold > 0 AND user_id = extension_request_events.user_id
 AND (token_id = 0 OR token_id = extension_request_events.token_id)
 AND extension_request_events.counted = ? AND extension_request_events.id > watermark
 AND extension_request_events.id <= cause_event_id
 AND extension_request_events.created_at > started_at - window_minutes * 60
 AND extension_request_events.created_at <= started_at)`, true)
	if err = db.Where("created_at < ? AND (review <> ? OR review IS NULL)", cutoff, policy.RoutineReview).
		Where("NOT EXISTS (?)", evidence).Delete(&policy.Event{}).Error; err != nil {
		return err
	}
	liveAudit := active.Session(&gorm.Session{}).Where("cause_event_id = extension_request_audits.event_id AND cause_event_id > 0 OR (id = extension_request_audits.subject_id AND extension_request_audits.created_at >= started_at)")
	if err = db.Where("created_at < ? AND NOT EXISTS (?)", cutoff, liveAudit).Delete(&policy.Audit{}).Error; err != nil {
		return err
	}
	if err = db.Where("created_at < ?", cutoff).Delete(&policy.Alert{}).Error; err != nil {
		return err
	}
	// Watermarks must survive retention, so historical scores cannot reappear.
	if !s.Enabled || !s.AlertEnabled {
		return nil
	}
	interval := int64(s.AlertMinutes) * 60
	end := now / interval * interval
	start := end - interval
	var previous policy.Alert
	err = db.Where("minutes = ?", s.AlertMinutes).Order("window_end DESC").Take(&previous).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	if err == nil {
		start = max(previous.WindowEnd, end-86400)
	}
	// Catch up at most one day after downtime; persist empty windows too so
	// multiple nodes do not repeatedly rescan every quiet interval.
	for ; start < end; start += interval {
		var count int64
		if err = db.Model(&policy.Event{}).Where("created_at >= ? AND created_at < ? AND decision = ? AND review <> ?", start, start+interval, "block", "false_positive").Count(&count).Error; err != nil {
			return err
		}
		alert := policy.Alert{Bucket: fmt.Sprintf("%d:%d", interval, start), WindowStart: start, WindowEnd: start + interval, Minutes: s.AlertMinutes, CreatedAt: now, Count: count}
		if count < int64(s.AlertThreshold) {
			alert.DeliveredAt = now
		}
		if err = db.Clauses(clause.OnConflict{DoNothing: true}).Create(&alert).Error; err != nil {
			return err
		}
	}
	var alerts []policy.Alert
	if err = db.Where("delivered_at = 0 AND lease_until <= ? AND next_attempt_at <= ?", now, now).Order("id").Limit(5).Find(&alerts).Error; err != nil {
		return err
	}
	for _, alert := range alerts {
		r := db.Model(&policy.Alert{}).Where("id = ? AND delivered_at = 0 AND lease_until <= ?", alert.ID, now).Update("lease_until", now+600)
		if r.Error != nil {
			return r.Error
		}
		if r.RowsAffected != 1 {
			continue
		}
		message := i18n.Translate("", "request_protection.alert", map[string]any{"count": alert.Count, "minutes": alert.Minutes})
		err = common.SendEmailWithTemplate(i18n.Translate("", "request_protection.subject"), strings.Join(s.AlertEmails, ";"), "<p>"+html.EscapeString(message)+"</p>", common.EmailTemplateData{Type: common.EmailTemplateRiskAlert})
		delivered := int64(0)
		if err == nil {
			delivered = now
		} else {
			common.SysError(fmt.Sprintf("request protection alert %d delivery failed", alert.ID))
		}
		if err = db.Model(&policy.Alert{}).Where("id = ?", alert.ID).Updates(map[string]any{"delivered_at": delivered, "lease_until": 0, "attempts": alert.Attempts + 1, "next_attempt_at": now + min(int64(3600), int64(60)*(1<<min(alert.Attempts, 6)))}).Error; err != nil {
			return err
		}
	}
	return nil
}
