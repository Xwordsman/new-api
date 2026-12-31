package events

import (
	"context"
	"slices"
	"strconv"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/events/newyear"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

type newYearTask struct{}

func RegisterTasks()                        { service.RegisterSystemTaskHandler(newYearTask{}) }
func (newYearTask) Type() string            { return "extension-new-year-2027" }
func (newYearTask) Interval() time.Duration { return time.Minute }
func (newYearTask) NewPayload() any         { return nil }
func (newYearTask) Enabled() bool {
	now := time.Now().Unix()
	return now >= newyear.Start && now < newyear.End+2*newyear.Day
}
func (newYearTask) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	status, message := model.SystemTaskStatusSucceeded, ""
	if err := settleNewYear(model.DB.WithContext(ctx), time.Now().Unix()); err != nil {
		status, message = model.SystemTaskStatusFailed, "New Year settlement failed"
		common.SysError(common.LogText("New Year settlement failed: %s", err.Error()))
	}
	if err := model.FinishSystemTask(task.TaskID, runnerID, status, nil, message); err != nil {
		common.SysError(common.LogText("New Year task completion failed: %s", err.Error()))
	}
}

func newYearProgress(c *gin.Context) {
	db := model.DB.WithContext(c.Request.Context())
	id := c.GetInt("id")
	s, _, err := readSettings(db)
	if err != nil || !s.NewYear {
		common.ApiErrorT(c, "No event available")
		return
	}
	var user model.User
	if err := db.Select("aff_code").Where("id = ?", id).Take(&user).Error; err != nil {
		common.ApiErrorT(c, "Event center is unavailable")
		return
	}
	a, err := readAwards(db)
	if err != nil {
		common.ApiErrorT(c, "Event center is unavailable")
		return
	}
	ids := []int{}
	for uid, p := range a.pairs {
		if uid == id || p.InviterID == id {
			ids = append(ids, uid)
		}
	}
	slices.SortFunc(ids, func(i, j int) int { return a.pairs[i].slot - a.pairs[j].slot })
	usage, err := challenges(db, ids, time.Now().Unix())
	if err != nil {
		common.ApiErrorT(c, "Event center is unavailable")
		return
	}
	rows := []gin.H{}
	for _, uid := range ids {
		p := a.pairs[uid]
		row := gin.H{"slot": p.slot, "completed": usage[uid].Completed, "ready": usage[uid].Ready, "first": p.first, "prize": float64(p.prize) / 100}
		// Only the invited member can see their own daily usage and spend.
		if uid == id {
			row["days"] = usage[uid].Days
		}
		rows = append(rows, row)
	}
	common.ApiSuccess(c, gin.H{"code": user.AffCode, "pairs": rows, "remaining": maxPairs - len(a.pairs)})
}

func openNewYearPacket(c *gin.Context) {
	id := c.GetInt("id")
	db := model.DB.WithContext(c.Request.Context())
	slot, err := strconv.Atoi(c.Param("slot"))
	now := time.Now().Unix()
	if err != nil || slot < 1 || slot > maxPairs || now < newyear.Start || now >= newyear.End {
		common.ApiErrorT(c, "No event available")
		return
	}
	s, _, err := readSettings(db)
	if err != nil || !s.NewYear {
		common.ApiErrorT(c, "No event available")
		return
	}
	a, err := readAwards(db)
	if err != nil {
		common.ApiErrorT(c, "Event center is unavailable")
		return
	}
	for _, p := range a.pairs {
		if p.slot != slot || id != p.userID && id != p.InviterID {
			continue
		}
		prize, err := payGift(db, *p, packetGift, id, now)
		if err != nil || prize == 0 {
			break
		}
		common.ApiSuccess(c, gin.H{"prize": float64(prize) / 100})
		return
	}
	common.ApiErrorT(c, "Red packet unavailable. Refresh your progress.")
}
