package benefits

import (
	"context"
	"errors"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/benefits/policy"
	"github.com/QuantumNous/new-api/extensions/referral/ledger"
	"github.com/QuantumNous/new-api/extensions/registrationrisk/guard"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"gorm.io/gorm"
)

func Migrate(db *gorm.DB) error { return policy.Migrate(db) }

func Enabled(db *gorm.DB) (bool, error) {
	c, err := policy.Read(db, time.Now().Unix(), false)
	return c.Enabled, err
}

type enrollmentKey struct{}

func Initialize() {
	model.ManualTrialSignup = func(tx *gorm.DB, user *model.User) (*gorm.DB, bool, error) {
		c, err := policy.Read(tx, time.Now().Unix(), false)
		if err != nil || !c.Enabled {
			return tx, false, err
		}
		if !c.Paused && c.Issuing {
			unverified := ""
			if decision := guard.SignupDecision(tx); decision != nil && !decision.VerifiedEmail && user.Email != "" {
				unverified = decision.Event.EmailHash
			}
			tx = tx.WithContext(context.WithValue(tx.Statement.Context, enrollmentKey{}, unverified))
		}
		user.Quota = 0
		return ledger.WithManualTrial(guard.WithoutSignupBonus(tx)), true, nil
	}
	model.ReferralRegistrationHook = func(tx *gorm.DB, user, inviter int, at int64) error {
		if err := ledger.Register(tx, user, inviter, at); err != nil {
			return err
		}
		unverified, enrolled := tx.Statement.Context.Value(enrollmentKey{}).(string)
		if !enrolled {
			return nil
		}
		member := policy.Member{UserID: user, JoinedAt: at, InviterID: inviter, Unverified: unverified}
		if inviter > 0 && inviter != user {
			member.NextReview = at
		}
		return tx.Create(&member).Error
	}
}

type reviewTask struct{}

func RegisterTasks()                       { service.RegisterSystemTaskHandler(reviewTask{}) }
func (reviewTask) Type() string            { return "extension-benefits" }
func (reviewTask) Interval() time.Duration { return time.Minute }
func (reviewTask) NewPayload() any         { return nil }

func (reviewTask) Enabled() bool {
	on, err := Enabled(model.DB)
	return err == nil && on
}

func (reviewTask) Run(ctx context.Context, task *model.SystemTask, runner string) {
	status, message := model.SystemTaskStatusSucceeded, ""
	if err := maintain(model.DB.WithContext(ctx), time.Now().Unix()); err != nil {
		status, message = model.SystemTaskStatusFailed, "Benefit review failed"
		common.SysError("benefits review: " + err.Error())
	}
	if err := model.FinishSystemTask(task.TaskID, runner, status, nil, message); err != nil {
		common.SysError("benefits task: " + err.Error())
	}
}

func maintain(db *gorm.DB, now int64) error {
	c, err := policy.Read(db, now, false)
	if err != nil || !c.Enabled || c.Paused {
		return err
	}
	if err := db.Model(&policy.Ticket{}).Where("state IN ? AND deadline <= ?", []string{"reserved", "ready"}, c.Clock).Update("state", "expired").Error; err != nil {
		return err
	}
	if err := db.Model(&policy.Ticket{}).Where("state = ? AND ends <= ?", "active", c.Clock).Update("state", "expired").Error; err != nil {
		return err
	}
	if err := policy.RevokeRefunds(db, c.Clock); err != nil {
		return err
	}
	if err := db.Where("started < ?", now-90*86400).Delete(&policy.Usage{}).Error; err != nil {
		return err
	}
	if !c.Issuing {
		return nil
	}
	var ids []int
	if err := db.Model(&policy.Member{}).Where("next_review > 0 AND next_review <= ?", now).Order("next_review,user_id").Limit(150).Pluck("user_id", &ids).Error; err != nil {
		return err
	}
	var reviewErr error
	for _, id := range ids {
		if err := policy.Review(db, id, now); err != nil {
			if !errors.Is(err, policy.ErrLimit) {
				reviewErr = errors.Join(reviewErr, err)
			}
			if err := db.Model(&policy.Member{}).Where("user_id = ? AND next_review > 0 AND next_review <= ?", id, now).Update("next_review", now+600).Error; err != nil {
				return err
			}
		}
	}
	return reviewErr
}
