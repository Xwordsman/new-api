package benefits

import (
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/benefits/policy"
	"github.com/QuantumNous/new-api/extensions/registrationrisk/guard"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func RegisterRoutes(api *gin.RouterGroup) {
	group := api.Group("/extensions/benefits", middleware.DisableCache())
	group.GET("/public", middleware.TryUserAuth(), public)
	group.GET("/me", middleware.UserAuth(), dashboard)
	group.GET("/history", middleware.UserAuth(), history)
	group.GET("/admin/claims", middleware.AdminAuth(), claimReport)
	group.GET("/admin/usage", middleware.AdminAuth(), usageReport)
	group.POST("/claim", middleware.UserAuth(), middleware.StrictSessionCookieOriginGuard(), middleware.UserCriticalRateLimit("benefits"), claim)
	group.GET("/settings", middleware.RootAuth(), settings)
	group.PUT("/settings", middleware.RootAuth(), middleware.StrictSessionCookieOriginGuard(), middleware.UserCriticalRateLimit("benefits-admin"), save)
}

func fail(ctx *gin.Context, err error) {
	var message *common.Message
	if errors.As(err, &message) {
		common.ApiError(ctx, message)
		return
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		common.SysError("benefits: " + err.Error())
	}
	common.ApiError(ctx, policy.ErrUnavailable)
}

func public(ctx *gin.Context) {
	now := time.Now().Unix()
	db := model.DB.WithContext(ctx.Request.Context())
	c, err := policy.Read(db, now, true)
	if err != nil {
		fail(ctx, err)
		return
	}
	if !c.Enabled && ctx.GetInt("role") < common.RoleAdminUser {
		common.ApiSuccess(ctx, gin.H{"enabled": false})
		return
	}
	var counters []guard.Counter
	start := (now+28800)/86400*86400 - 28800
	trialKey, inviteKey := fmt.Sprintf("benefits:trial:%d", start), fmt.Sprintf("benefits:budget:%d", start)
	if err := db.Where(clause.Eq{Column: "key", Value: []string{trialKey, inviteKey}}).Find(&counters).Error; err != nil {
		fail(ctx, err)
		return
	}
	var trialFull, inviteFull bool
	for _, counter := range counters {
		switch counter.Key {
		case trialKey:
			trialFull = float64(counter.Count)/common.QuotaPerUnit+c.Amount > c.Budget+1e-9
		case inviteKey:
			inviteFull = float64(counter.Count)/common.QuotaPerUnit+c.Rules["invite"].Cap > c.InviteBudget+1e-9
		}
	}
	c.CostRatio = 0
	c.Budget = 0
	c.InviteBudget = 0
	common.ApiSuccess(ctx, gin.H{"enabled": c.Enabled, "campaign": c, "trialFull": trialFull, "inviteFull": inviteFull, "now": now, "unit": common.QuotaPerUnit})
}

func dashboard(ctx *gin.Context) {
	db := model.DB.WithContext(ctx.Request.Context())
	user := ctx.GetInt("id")
	now := time.Now().Unix()
	data, err := policy.Dashboard(db, user, now)
	if err != nil {
		fail(ctx, err)
		return
	}
	common.ApiSuccess(ctx, data)
}

func history(ctx *gin.Context) {
	var input struct {
		Before int    `form:"before" binding:"min=0"`
		Filter string `form:"filter" binding:"oneof=expired all"`
	}
	if err := ctx.ShouldBindQuery(&input); err != nil {
		fail(ctx, policy.ErrInvalid)
		return
	}
	db := model.DB.WithContext(ctx.Request.Context())
	items, err := policy.History(db, ctx.GetInt("id"), time.Now().Unix(), input.Filter == "expired", input.Before)
	if err != nil {
		fail(ctx, err)
		return
	}
	common.ApiSuccess(ctx, items)
}

func claimReport(ctx *gin.Context) {
	var input policy.ReportFilter
	if err := ctx.ShouldBindQuery(&input); err != nil {
		fail(ctx, policy.ErrInvalid)
		return
	}
	report, err := policy.Claims(model.DB.WithContext(ctx.Request.Context()), input, time.Now().Unix())
	if err != nil {
		fail(ctx, err)
		return
	}
	common.ApiSuccess(ctx, report)
}

func usageReport(ctx *gin.Context) {
	var input policy.ReportFilter
	if err := ctx.ShouldBindQuery(&input); err != nil {
		fail(ctx, policy.ErrInvalid)
		return
	}
	report, err := policy.CouponUsage(model.DB.WithContext(ctx.Request.Context()), input, time.Now().Unix())
	if err != nil {
		fail(ctx, err)
		return
	}
	common.ApiSuccess(ctx, report)
}

func claim(ctx *gin.Context) {
	var input struct {
		Action string `json:"action"`
		ID     int    `json:"id"`
	}
	if err := ctx.ShouldBindJSON(&input); err != nil {
		fail(ctx, policy.ErrInvalid)
		return
	}
	err := policy.Claim(model.DB.WithContext(ctx.Request.Context()), ctx.GetInt("id"), input.Action, input.ID, time.Now().Unix())
	if err != nil {
		fail(ctx, err)
		return
	}
	common.ApiSuccess(ctx, true)
}

func settings(ctx *gin.Context) {
	db := model.DB.WithContext(ctx.Request.Context())
	now := time.Now().Unix()
	c, err := policy.Read(db, now, true)
	if err != nil {
		fail(ctx, err)
		return
	}
	var names []string
	for group := range ratio_setting.GetGroupRatioCopy() {
		if policy.SelectableGroup(group) {
			names = append(names, group)
		}
	}
	models, err := model.EnabledModelsByGroup(db, names)
	if err != nil {
		fail(ctx, err)
		return
	}
	groups := make([]gin.H, 0, len(names))
	for _, name := range setting.OrderGroupNames(names) {
		groups = append(groups, gin.H{"name": name, "models": models[name]})
	}
	var stats struct {
		Invited   int64
		Qualified int64
		Claimed   int64
		Activated int64
		Paid      int64
		Retained  int64
		Original  int64
	}
	result := db.Model(&policy.Member{}).Where("inviter_id > 0").Select("COUNT(*) AS invited,COALESCE(SUM(CASE WHEN last_use >= joined_at + 604800 THEN 1 ELSE 0 END),0) AS retained").Scan(&stats)
	if result.Error != nil {
		fail(ctx, result.Error)
		return
	}
	var summary struct {
		Qualified int64
		Claimed   int64
		Activated int64
		Paid      int64
		Original  int64
	}
	err = db.Model(&policy.Ticket{}).Select(`COALESCE(SUM(CASE WHEN kind = 'invite' THEN 1 ELSE 0 END),0) AS qualified,
 COALESCE(SUM(CASE WHEN claimed_at > 0 THEN 1 ELSE 0 END),0) AS claimed,
 COALESCE(SUM(CASE WHEN starts > 0 THEN 1 ELSE 0 END),0) AS activated,
 COALESCE(SUM(CASE WHEN kind = 'payment' AND state <> 'revoked' THEN 1 ELSE 0 END),0) AS paid,
 COALESCE(SUM(used),0) AS original`).Scan(&summary).Error
	if err != nil {
		fail(ctx, err)
		return
	}
	stats.Qualified = summary.Qualified
	stats.Claimed = summary.Claimed
	stats.Activated = summary.Activated
	stats.Paid = summary.Paid
	stats.Original = summary.Original
	common.ApiSuccess(ctx, gin.H{"settings": c.Settings, "groups": groups, "stats": stats, "unit": common.QuotaPerUnit})
}

func save(ctx *gin.Context) {
	var input struct {
		policy.Settings
		Pool string `json:"pool"` // Older clients sent an alias in group.
	}
	ctx.Request.Body = http.MaxBytesReader(ctx.Writer, ctx.Request.Body, 400000)
	if err := ctx.ShouldBindJSON(&input); err != nil || input.Pool != "" {
		fail(ctx, policy.ErrInvalid)
		return
	}
	if err := policy.Save(model.DB.WithContext(ctx.Request.Context()), input.Settings, ctx.GetInt("id"), time.Now().Unix()); err != nil {
		fail(ctx, err)
		return
	}
	common.ApiSuccess(ctx, true)
}
