package luckydraw

import (
	"context"
	"time"

	"github.com/QuantumNous/new-api/common"
	payments "github.com/QuantumNous/new-api/extensions/checkin/policy"
	"github.com/QuantumNous/new-api/extensions/luckydraw/policy"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func Migrate(db *gorm.DB) error { return policy.Migrate(db) }

func Initialize() {
	payments.PaymentChanged = policy.RecordChancePayment
	policy.ReadSpend = model.ReadLuckyDrawSpend
}

// Refresh infrequent visitors before the usage logs rotate. The dashboard and
// draw paths independently catch up through the current second on demand.
type spendTask struct{}

func RegisterTasks()                      { service.RegisterSystemTaskHandler(spendTask{}) }
func (spendTask) Type() string            { return "lucky_draw_spend" }
func (spendTask) Interval() time.Duration { return time.Minute }
func (spendTask) NewPayload() any         { return struct{}{} }
func (spendTask) Enabled() bool {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var cursor policy.SpendCursor
	return model.DB.WithContext(ctx).Where("through < ?", time.Now().Add(-time.Hour).Unix()).Take(&cursor).Error == nil
}
func (spendTask) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	db := model.DB.WithContext(ctx)
	now := time.Now().Unix()
	var users []int
	err := db.Model(&policy.SpendCursor{}).Where("through < ?", now-3600).Order("through,user_id").Limit(50).Pluck("user_id", &users).Error
	for _, userID := range users {
		if syncErr := policy.SyncSpend(db, userID, now); syncErr != nil {
			err = syncErr
		}
	}
	status, message := model.SystemTaskStatusSucceeded, ""
	if err != nil {
		status, message = model.SystemTaskStatusFailed, "Unable to refresh lucky draw chances"
		common.SysError("lucky draw spend: " + err.Error())
	}
	if err := model.FinishSystemTask(task.TaskID, runnerID, status, nil, message); err != nil {
		common.SysError("lucky draw task finish: " + err.Error())
	}
}

func Enabled(db *gorm.DB) (bool, error) {
	s, err := policy.GetSettings(db)
	return s.Enabled, err
}

func RegisterRoutes(api *gin.RouterGroup) {
	users := api.Group("/extensions/lucky-draw", middleware.UserAuth(), middleware.DisableCache())
	users.GET("/dashboard", dashboard)
	users.GET("/history", history)
	users.GET("/result/:key", result)
	users.GET("/winners", winners)
	users.POST("/draw", middleware.StrictSessionCookieOriginGuard(), middleware.UserCriticalRateLimit("lucky-draw"), draw)
	api.GET("/extensions/lucky-draw/site-history", middleware.AdminAuth(), middleware.DisableCache(), siteHistory)
	admin := api.Group("/extensions/lucky-draw", middleware.RootAuth(), middleware.DisableCache())
	admin.GET("/settings", getSettings)
	admin.GET("/summary", summary)
	admin.GET("/records", records)
	admin.GET("/records/:id", snapshot)
	admin.GET("/accounts", accounts)
	admin.GET("/audit", audit)
	admin.GET("/chance-payments", chancePayments)
	admin.GET("/adjustments", adjustments)
	writes := admin.Group("", middleware.StrictSessionCookieOriginGuard(), middleware.UserCriticalRateLimit("lucky-draw-admin"))
	writes.PUT("/settings", putSettings)
	writes.POST("/accounts/:id", updateAccount)
	writes.POST("/accounts/:id/chances", adjustChances)
}
