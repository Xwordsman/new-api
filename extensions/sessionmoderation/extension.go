package sessionmoderation

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/requestprotection/policy"
	"github.com/QuantumNous/new-api/extensions/sessionmoderation/engine"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func RegisterRoutes(api *gin.RouterGroup) {
	admin := api.Group("/extensions/session-moderation/admin", middleware.RootAuth(), middleware.DisableCache())
	admin.GET("/settings", func(c *gin.Context) {
		s, err := engine.Load(model.DB.WithContext(c.Request.Context()))
		respond(c, s, err)
	})
	admin.GET("/overview", overview)
	admin.GET("/records", records)
	admin.GET("/records/:id", detail)
	write := admin.Group("", middleware.StrictSessionCookieOriginGuard(), middleware.UserCriticalRateLimit("session-moderation"))
	write.PUT("/settings", save)
	write.POST("/review", review)
	write.POST("/test", test)
}

func respond(c *gin.Context, data any, err error) {
	switch {
	case err == nil:
		common.ApiSuccess(c, data)
	case errors.Is(err, engine.ErrInvalid), errors.Is(err, engine.ErrConflict):
		common.ApiError(c, err)
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorT(c, "Request protection record not found")
	default:
		common.SysError("session moderation admin query failed")
		common.ApiErrorT(c, "Request protection is temporarily unavailable")
	}
}

func save(c *gin.Context) {
	var s engine.Settings
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 128<<10)
	if common.DecodeJsonBody(c.Request.Body, &s) != nil || s.Validate() != nil || (s.Mode != "off" && service.ValidateModerationChannel(c.Request.Context(), s) != nil) {
		respond(c, nil, engine.ErrInvalid)
		return
	}
	s, err := engine.Save(model.DB.WithContext(c.Request.Context()), s, c.GetInt("id"))
	if err == nil {
		service.ResetModerationQueue(s.Revision)
	}
	respond(c, s, err)
}

func review(c *gin.Context) {
	var req struct {
		ID     int64
		Action string
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2048)
	if common.DecodeJsonBody(c.Request.Body, &req) != nil {
		respond(c, nil, engine.ErrInvalid)
		return
	}
	respond(c, nil, engine.Review(model.DB.WithContext(c.Request.Context()), req.ID, req.Action, c.GetInt("id"), time.Now()))
}

func test(c *gin.Context) {
	var req struct {
		Settings engine.Settings
		Body     string
		Semantic bool
		EventID  int64 `json:"event_id"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20)
	if common.DecodeJsonBody(c.Request.Body, &req) != nil || req.Settings.Validate() != nil || (req.Semantic && !req.Settings.External) {
		respond(c, nil, engine.ErrInvalid)
		return
	}
	j := engine.Job{Settings: req.Settings}
	if req.EventID > 0 {
		var event engine.Event
		if err := model.DB.WithContext(c.Request.Context()).First(&event, req.EventID).Error; err != nil {
			respond(c, nil, err)
			return
		}
		var segments []policy.Segment
		if common.UnmarshalJsonStr(event.Excerpt, &segments) != nil || len(segments) == 0 {
			respond(c, nil, engine.ErrInvalid)
			return
		}
		j.Event.ChannelID, j.Event.Kind = event.ChannelID, event.Kind
		j.Sample = req.Settings.Sample(policy.Input{Segments: segments, Uninspected: event.Partial})
	} else if req.Body != "" {
		segments, partial := policy.Extract([]byte(req.Body), "openai_responses")
		j.Sample = req.Settings.Sample(policy.Input{Segments: segments, Uninspected: partial})
	}
	a := engine.Assessment{Verdict: "uninspected"}
	if req.Semantic {
		a = service.RunModerationReview(c.Request.Context(), &j)
	}
	respond(c, gin.H{"sample": j.Sample, "assessment": a, "action": req.Settings.Action(a, j.Sample.Partial), "prompt": req.Settings.Prompt(), "tokens": j.Event.Tokens, "latency_ms": j.Event.LatencyMS}, nil)
}

func detail(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id < 1 {
		respond(c, nil, engine.ErrInvalid)
		return
	}
	var e engine.Event
	err = model.DB.WithContext(c.Request.Context()).First(&e, id).Error
	respond(c, e, err)
}

func records(c *gin.Context) {
	db := model.DB.WithContext(c.Request.Context())
	page, _ := strconv.Atoi(c.Query("page"))
	page = min(100000, max(1, page))
	if uid := c.Query("user"); uid != "" {
		id, err := strconv.Atoi(uid)
		if err != nil || id <= 0 {
			respond(c, nil, engine.ErrInvalid)
			return
		}
		db = db.Where("user_id = ?", id)
	}
	db = db.Offset((page - 1) * 25).Limit(26)
	switch c.Query("view") {
	case "sessions":
		var rows []engine.State
		if c.Query("active") == "true" {
			db = db.Where("expires_at > ?", time.Now().Unix())
		}
		err := db.Order("expires_at DESC, last_seen DESC, id").Find(&rows).Error
		respond(c, rows, err)
	case "users":
		var rows []struct {
			UserID    int   `json:"user_id"`
			Incidents int64 `json:"incidents"`
			Sessions  int64 `json:"sessions"`
			Keys      int64 `gorm:"column:key_count" json:"keys"`
		}
		err := db.Model(&engine.Event{}).Select("user_id, COUNT(DISTINCT request_id) AS incidents, COUNT(DISTINCT session) AS sessions, COUNT(DISTINCT token_id) AS key_count").Where("(kind = ? OR verdict = ?) AND review <> ?", "upstream", "unsafe", "false_positive").Group("user_id").Order("incidents DESC, user_id").Scan(&rows).Error
		respond(c, rows, err)
	default:
		var rows []engine.Event
		if c.Query("view") == "upstream" {
			db = db.Where("kind = ?", "upstream")
		}
		for _, key := range []string{"request_id", "category", "session", "mode", "action", "verdict"} {
			if value := c.Query(key); value != "" {
				db = db.Where(key+" = ?", value)
			}
		}
		err := db.Omit("excerpt", "reason", "evidence").Order("id DESC").Find(&rows).Error
		respond(c, rows, err)
	}
}

func overview(c *gin.Context) {
	db := model.DB.WithContext(c.Request.Context()).Model(&engine.Event{})
	today := time.Now().UTC().Truncate(24 * time.Hour).Unix()
	type stats struct {
		Day            int64 `json:"day"`
		Reviews        int64 `json:"reviews"`
		Refusals       int64 `json:"refusals"`
		Risks          int64 `json:"risks"`
		Tokens         int64 `json:"tokens"`
		FalsePositives int64 `json:"false_positives"`
		Reviewed       int64 `json:"reviewed"`
		OldOnly        int64 `json:"old_only"`
		NewOnly        int64 `json:"new_only"`
	}
	days := make([]stats, 7)
	for i := range days {
		day := today - int64(i)*86400
		err := db.Session(&gorm.Session{}).Select(`COUNT(CASE WHEN kind = 'review' AND verdict <> 'uninspected' THEN 1 END) AS reviews,
 COUNT(CASE WHEN kind = 'upstream' THEN 1 END) AS refusals,
 COUNT(DISTINCT CASE WHEN verdict = 'unsafe' OR kind = 'upstream' THEN session END) AS risks,
 COALESCE(SUM(tokens),0) AS tokens, COUNT(CASE WHEN review = 'false_positive' THEN 1 END) AS false_positives,
 COUNT(CASE WHEN review <> '' THEN 1 END) AS reviewed,
 COUNT(CASE WHEN old_decision = 'block' AND verdict = 'allow' THEN 1 END) AS old_only,
 COUNT(CASE WHEN old_decision = 'allow' AND verdict = 'unsafe' THEN 1 END) AS new_only`).Where("created >= ? AND created < ?", day, day+86400).Scan(&days[i]).Error
		if err != nil {
			respond(c, nil, err)
			return
		}
		days[i].Day = day
	}
	respond(c, gin.H{"days": days, "queue": service.ModerationStats(), "timings": service.ModerationTimings()}, nil)
}

type maintenance struct{}

func RegisterTasks()                        { service.RegisterSystemTaskHandler(maintenance{}) }
func (maintenance) Type() string            { return "extension-session-moderation" }
func (maintenance) Interval() time.Duration { return time.Hour }
func (maintenance) NewPayload() any         { return struct{}{} }
func (maintenance) Enabled() bool           { return true }
func (maintenance) Run(ctx context.Context, task *model.SystemTask, runner string) {
	err := Maintain(model.DB.WithContext(ctx), time.Now().Unix())
	status, message := model.SystemTaskStatusSucceeded, ""
	if err != nil {
		status, message = model.SystemTaskStatusFailed, "Request protection is temporarily unavailable"
	}
	if err := model.FinishSystemTask(task.TaskID, runner, status, nil, message); err != nil {
		common.SysError("session moderation cleanup failed")
	}
}

func Maintain(db *gorm.DB, now int64) error {
	s, err := engine.Load(db)
	if err != nil {
		return err
	}
	if err := db.Where("last_seen < ? AND expires_at <= ?", now-86400, now).Delete(&engine.State{}).Error; err != nil {
		return err
	}
	active := db.Model(&engine.State{}).Select("cause").Where("expires_at > ?", now)
	return db.Where("created < ? AND id NOT IN (?)", now-int64(s.Retention)*86400, active).Delete(&engine.Event{}).Error
}
