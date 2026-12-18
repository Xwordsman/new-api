package policy

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"slices"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Only users with eligible principal need to read usage logs.
type SpendCursor struct {
	UserID   int `gorm:"primaryKey;autoIncrement:false"`
	StartAt  int64
	Through  int64 `gorm:"index"`
	Revision int64
}

func (SpendCursor) TableName() string { return "extension_lucky_draw_cursors" }

// Keep only pseudonymous settlement facts so log rotation never reverses
// earned chances. Refund markers have no charge time and no positive quota.
type SpendCharge struct {
	Digest    string `gorm:"type:char(64);primaryKey"`
	UserID    int    `gorm:"index:idx_lucky_spend_time,priority:1"`
	ChargedAt int64  `gorm:"index:idx_lucky_spend_time,priority:2"`
	Quota     int64
	Refunded  int64
}

func (SpendCharge) TableName() string { return "extension_lucky_draw_charges" }

type SpendEvent struct {
	ID     string
	At     int64
	Quota  int
	Refund bool
	Task   bool
}

var ReadSpend func(db *gorm.DB, userID int, start, end int64) ([]SpendEvent, error)

// Read the separate log database before taking the lottery lock. A concurrent
// refresh invalidates this snapshot. The overlap catches delayed log inserts.
func SyncSpend(db *gorm.DB, userID int, now int64) error {
	for {
		var cursor SpendCursor
		err := db.First(&cursor, "user_id = ?", userID).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		if now < cursor.StartAt || now < cursor.Through {
			return nil
		}
		if ReadSpend == nil {
			return ErrUnavailable
		}
		start := max(cursor.StartAt, cursor.Through-300)
		end := min(now, start+86400)
		events, err := ReadSpend(db, userID, start, end)
		if err != nil {
			return err
		}
		stale := false
		err = db.Transaction(func(tx *gorm.DB) error {
			if _, err := lockSettings(tx); err != nil {
				return err
			}
			updated := tx.Model(&SpendCursor{}).Where("user_id = ? AND revision = ?", userID, cursor.Revision).Updates(map[string]any{"through": end, "revision": cursor.Revision + 1})
			if updated.Error != nil {
				return updated.Error
			}
			if updated.RowsAffected == 0 {
				stale = true
				return nil
			}
			changed := false
			for batch := range slices.Chunk(events, 100) {
				saved, err := saveSpendEvents(tx, userID, cursor.StartAt, batch)
				if err != nil {
					return err
				}
				changed = changed || saved
			}
			if changed {
				return matchSpend(tx, userID, ChancePayment{})
			}
			return nil
		})
		if err != nil || (!stale && end == now) {
			return err
		}
	}
}

func saveSpendEvents(tx *gorm.DB, userID int, startAt int64, events []SpendEvent) (bool, error) {
	keys := make([]string, len(events))
	for i, event := range events {
		keys[i] = fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("%d:%t:%s", userID, event.Task, event.ID))))
	}
	var rows []SpendCharge
	if err := tx.Where("digest IN ?", keys).Find(&rows).Error; err != nil {
		return false, err
	}
	existing := make(map[string]SpendCharge, len(rows))
	for _, row := range rows {
		existing[row.Digest] = row
	}
	changes := map[string]SpendCharge{}
	for i, event := range events {
		key := keys[i]
		charge := existing[key]
		if pending, ok := changes[key]; ok {
			charge = pending
		}
		before := charge
		charge.UserID, charge.Digest = userID, key
		switch {
		case event.Refund:
			marker := fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("refund:%s:%d:%d", key, event.At, event.Quota))))
			// The cursor update serializes this user's writers. FirstOrCreate
			// also distinguishes repeats on MySQL with clientFoundRows enabled.
			result := tx.Where("digest = ?", marker).FirstOrCreate(&SpendCharge{Digest: marker, UserID: userID})
			if result.Error != nil {
				return false, result.Error
			}
			if result.RowsAffected == 0 {
				continue
			}
			charge.Refunded += min(int64(event.Quota), int64(common.MaxWalletQuota)-charge.Refunded)
		case event.Task:
			if event.At < startAt || event.Quota <= 0 {
				if charge.Quota == 0 {
					continue
				}
				charge.Quota = 0
				break
			}
			charge.ChargedAt, charge.Quota = event.At, int64(event.Quota)
		case charge.ChargedAt == 0 && event.At >= startAt:
			charge.ChargedAt, charge.Quota = event.At, int64(event.Quota)
		default:
			continue
		}
		if before != charge {
			changes[key] = charge
		}
	}
	if len(changes) == 0 {
		return false, nil
	}
	rows = rows[:0]
	for _, charge := range changes {
		rows = append(rows, charge)
	}
	err := tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "digest"}}, DoUpdates: clause.AssignmentColumns([]string{"charged_at", "quota", "refunded"})}).Create(&rows).Error
	return true, err
}
