package sessionmoderation

import (
	"context"
	"errors"
	"net/http"
	"reflect"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/sessionmoderation/engine"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/requestcontent"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
	"gorm.io/gorm"
)

func RegisterRoutes(api *gin.RouterGroup) {
	const prefix = "/extensions/session-moderation/admin"
	admin := api.Group(prefix, middleware.RootAuth(), middleware.DisableCache())
	staff := api.Group(prefix, middleware.AdminAuth(), middleware.DisableCache(), middleware.RequirePermission(authz.ModerationView))
	admin.GET("/settings", func(c *gin.Context) {
		s, err := engine.Load(model.DB.WithContext(c.Request.Context()))
		respond(c, s, err)
	})
	admin.GET("/channels", channels)
	staff.GET("/overview", overview)
	staff.GET("/records", records)
	staff.GET("/records/:id", detail)
	write := admin.Group("", middleware.StrictSessionCookieOriginGuard(), middleware.UserCriticalRateLimit("session-moderation"))
	write.PUT("/settings", save)
	staff.POST("/review", middleware.RequirePermission(authz.ModerationUnblock), middleware.StrictSessionCookieOriginGuard(), middleware.UserCriticalRateLimit("session-moderation"), review)
	write.POST("/test", test)
}

func respond(c *gin.Context, data any, err error) {
	switch {
	case err == nil:
		common.ApiSuccess(c, data)
	case errors.Is(err, engine.ErrInvalid), errors.Is(err, engine.ErrConflict):
		common.ApiError(c, err)
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorT(c, "Session moderation record not found")
	default:
		common.SysError("session moderation admin query failed")
		common.ApiErrorT(c, "Session moderation is temporarily unavailable")
	}
}

func channels(c *gin.Context) {
	rows, err := service.ReviewChannelChoices(c.Request.Context())
	respond(c, rows, err)
}

// Only validate the submitted document strictly. Persisted settings can come
// from an older gateway version and are upgraded by engine.Load.
func decodePolicy(data common.RawMessage) (engine.Settings, error) {
	s, err := engine.DecodeSettings(data)
	if err != nil {
		return s, engine.ErrInvalid
	}
	root := gjson.ParseBytes(data)
	if !validPolicyFields(root, reflect.TypeFor[engine.Settings]()) {
		return s, engine.ErrInvalid
	}
	seen := map[string]bool{}
	valid := true
	root.Get("rules").ForEach(func(k, v gjson.Result) bool {
		if seen[k.String()] || !validPolicyFields(v, reflect.TypeFor[engine.Rule]()) {
			valid = false
			return false
		}
		seen[k.String()] = true
		return true
	})
	if !valid || len(seen) != len(s.Rules) {
		return s, engine.ErrInvalid
	}
	return s, nil
}

func validPolicyFields(value gjson.Result, typ reflect.Type) bool {
	allowed := map[string]bool{}
	for i := range typ.NumField() {
		if name := typ.Field(i).Tag.Get("json"); name != "" {
			allowed[name] = true
		}
	}
	valid := value.IsObject()
	value.ForEach(func(k, v gjson.Result) bool {
		valid = allowed[k.String()] && v.Type != gjson.Null
		delete(allowed, k.String())
		return valid
	})
	return valid
}

func save(c *gin.Context) {
	var raw common.RawMessage
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 128<<10)
	if common.DecodeJsonBody(c.Request.Body, &raw) != nil {
		respond(c, nil, engine.ErrInvalid)
		return
	}
	s, err := decodePolicy(raw)
	if err == nil && s.Mode != "off" {
		err = service.ValidateModerationChannel(c.Request.Context(), s)
	}
	if errors.Is(err, service.ErrReviewHostConflict) {
		common.ApiErrorT(c, "Review channel must use a separate provider host")
		return
	}
	if err != nil {
		respond(c, nil, err)
		return
	}
	db := model.DB.WithContext(c.Request.Context())
	previous, err := engine.Load(db)
	if err != nil {
		respond(c, nil, err)
		return
	}
	updated, err := engine.Save(db, s, c.GetInt("id"))
	if err == nil {
		var changed []string
		typ := reflect.TypeFor[engine.Settings]()
		before, after := reflect.ValueOf(previous), reflect.ValueOf(s)
		for i := range typ.NumField() {
			name := typ.Field(i).Tag.Get("json")
			if name != "" && !reflect.DeepEqual(before.Field(i).Interface(), after.Field(i).Interface()) {
				changed = append(changed, name)
			}
		}
		middleware.SetAdminAuditParams(c, model.AuditFields{"fields": changed})
		service.ResetModerationQueue(updated.Revision)
	}
	respond(c, updated, err)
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
	if c.GetInt("role") != common.RoleRootUser && req.Action != "release" {
		c.AbortWithStatus(http.StatusForbidden)
		return
	}
	err := engine.Review(model.DB.WithContext(c.Request.Context()), req.ID, req.Action, c.GetInt("id"), time.Now())
	if err == nil {
		middleware.SetAdminAuditParams(c, model.AuditFields{"event_id": req.ID, "decision": req.Action})
	}
	respond(c, nil, err)
}

func test(c *gin.Context) {
	var req struct {
		Settings common.RawMessage
		Body     string
		Semantic bool
		EventID  int64 `json:"event_id"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20)
	if common.DecodeJsonBody(c.Request.Body, &req) != nil {
		respond(c, nil, engine.ErrInvalid)
		return
	}
	s, err := decodePolicy(req.Settings)
	if err != nil || (req.Semantic && !s.External) {
		respond(c, nil, engine.ErrInvalid)
		return
	}
	j := engine.Job{Settings: s}
	if req.EventID > 0 {
		if !authz.Can(c.GetInt("id"), c.GetInt("role"), authz.ModerationExcerpts) {
			respond(c, nil, engine.ErrInvalid)
			return
		}
		current, err := engine.Load(model.DB.WithContext(c.Request.Context()))
		if err != nil {
			respond(c, nil, err)
			return
		}
		var event engine.Event
		if err := visibleEvents(c).Where("created > ?", current.ExcerptCutoff(time.Now().Unix())).First(&event, req.EventID).Error; err != nil {
			respond(c, nil, err)
			return
		}
		var segments []requestcontent.Segment
		if common.UnmarshalJsonStr(event.Excerpt, &segments) != nil || len(segments) == 0 {
			respond(c, nil, engine.ErrInvalid)
			return
		}
		j.Event.ChannelID, j.Event.Kind = event.ChannelID, event.Kind
		if segments[len(segments)-1].Source == "omitted" && event.Partial == "" {
			event.Partial = "excerpt_limit"
		}
		j.Sample = s.Sample(requestcontent.Input{Segments: segments, Uninspected: event.Partial})
		if !s.HasReviewInput(j.Sample) {
			respond(c, nil, engine.ErrInvalid)
			return
		}
	} else if req.Body != "" {
		segments, partial := requestcontent.ReviewConversation([]byte(req.Body), "openai_responses", s.ReviewSystem())
		j.Sample = s.Sample(requestcontent.Input{Segments: segments, Uninspected: partial})
	}
	a := engine.Assessment{Verdict: "uninspected"}
	if req.Semantic {
		a = service.RunModerationReview(c.Request.Context(), &j)
		if a.Verdict == "unsafe" || a.Verdict == "allow" || a.Verdict == "uncertain" {
			service.ResumeModeration(c.Request.Context(), s)
		}
	}
	var prompt string
	if s.Reviewer == engine.GeminiDecision2 {
		decisions, err := s.Decisions(j.Sample)
		if err != nil {
			respond(c, nil, err)
			return
		}
		data, err := common.Marshal(decisions.Questions)
		if err != nil {
			respond(c, nil, err)
			return
		}
		formatted, err := common.IndentJson(data)
		if err != nil {
			respond(c, nil, err)
			return
		}
		prompt = string(formatted)
	} else {
		prompt = s.Prompt()
	}
	respond(c, gin.H{"reviewer": j.Event.Reviewer, "sample": j.Sample, "assessment": a, "action": s.Action(a, j.Sample.Partial), "prompt": prompt, "tokens": j.Event.Tokens, "latency_ms": j.Event.LatencyMS}, nil)
}

func visibleEvents(c *gin.Context) *gorm.DB {
	db := model.DB.WithContext(c.Request.Context()).Model(&engine.Event{})
	if c.GetInt("role") != common.RoleRootUser {
		db = db.Where("mode = ? AND action <> ?", "enforce", "observe")
	}
	return db
}

type eventRecord struct {
	engine.Event
	Username      string `json:"username"`
	Preview       string `json:"preview,omitempty"`
	ExcerptStatus string `json:"excerpt_status"`
	LocalVerdict  string `json:"local_verdict,omitempty"`
	ConsumedQuota *int64 `json:"consumed_quota,omitempty"`
	*hourlyGroup
}

// The maintenance task runs hourly. Apply the current policy on every read,
// including when the operator has just shortened the retention period.
func (r *eventRecord) present(canRead bool, cutoff int64, list bool) {
	switch {
	case !canRead:
		r.ExcerptStatus = "restricted"
		r.Reason, r.Excerpt, r.Evidence = "", "", ""
	case r.Created <= cutoff || r.Excerpt == "[]":
		r.ExcerptStatus = "expired"
		if r.Excerpt == "" {
			r.ExcerptStatus = "missing"
		}
		r.Reason, r.Excerpt, r.Evidence = "", "", ""
	case r.Excerpt == "":
		r.ExcerptStatus = "missing"
	default:
		r.ExcerptStatus = "available"
	}
	if !list {
		return
	}
	var segments []requestcontent.Segment
	if r.Excerpt != "" && common.UnmarshalJsonStr(r.Excerpt, &segments) == nil {
		for i := len(segments) - 1; i >= 0; i-- {
			if segments[i].Source == "current" && strings.TrimSpace(segments[i].Text) != "" {
				r.Preview = reviewPreview(segments[i].Text)
				break
			}
		}
	}
	r.Reason = reviewPreview(r.Reason)
	r.Excerpt, r.Evidence = "", ""
}

func reviewPreview(value string) string {
	chars := []rune(strings.Join(strings.Fields(value), " "))
	if len(chars) > 120 {
		return string(chars[:120]) + "…"
	}
	return string(chars)
}

func excerptAccess(c *gin.Context) (bool, int64, error) {
	if !authz.Can(c.GetInt("id"), c.GetInt("role"), authz.ModerationExcerpts) {
		return false, 0, nil
	}
	s, err := engine.Load(model.DB.WithContext(c.Request.Context()))
	return true, s.ExcerptCutoff(time.Now().Unix()), err
}

// Resolve only the users on the visible page. Deleted accounts keep their IDs.
func recordUsernames(ctx context.Context, ids []int) (map[int]string, error) {
	names := make(map[int]string, len(ids))
	if len(ids) == 0 {
		return names, nil
	}
	var users []struct {
		ID       int
		Username string
	}
	err := model.DB.WithContext(ctx).Model(&model.User{}).Select("id", "username").Where("id IN ?", ids).Find(&users).Error
	for _, user := range users {
		names[user.ID] = user.Username
	}
	return names, err
}

func detail(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id < 1 {
		respond(c, nil, engine.ErrInvalid)
		return
	}
	var e engine.Event
	db := visibleEvents(c)
	canRead, cutoff, err := excerptAccess(c)
	if err != nil {
		respond(c, nil, err)
		return
	}
	if !canRead {
		db = db.Omit("excerpt", "reason", "evidence")
	}
	err = db.First(&e, id).Error
	if err != nil {
		respond(c, nil, err)
		return
	}
	names, err := recordUsernames(c.Request.Context(), []int{e.UserID})
	row := eventRecord{Event: e, Username: names[e.UserID]}
	row.present(canRead, cutoff, false)
	if err == nil && e.Kind == "upstream" && e.RequestID != "" {
		err = visibleEvents(c).Where("user_id = ? AND request_id = ? AND kind = ?", e.UserID, e.RequestID, "review").
			Order("id DESC").Limit(1).Pluck("verdict", &row.LocalVerdict).Error
		// Refusals with delivered output may have legitimate consumption. Surface
		// the logged amount only when an actual consumption record is available.
		if c.GetInt("role") == common.RoleRootUser && model.LOG_DB != nil {
			ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Second)
			defer cancel()
			var total struct {
				Entries int64
				Quota   int64
			}
			result := model.LOG_DB.WithContext(ctx).Model(&model.Log{}).
				Where("user_id = ? AND request_id = ? AND type = ?", e.UserID, e.RequestID, model.LogTypeConsume).
				Select("COUNT(*) AS entries, COALESCE(SUM(quota),0) AS quota").Scan(&total)
			if result.Error == nil && total.Entries > 0 {
				row.ConsumedQuota = &total.Quota
			}
		}
	}
	respond(c, row, err)
}

// Older clients use page and expect a bare array with a 26th lookahead row.
// For the console, count the filtered result (including any GROUP BY) before paging.
func recordPage(c *gin.Context, db *gorm.DB, order string, rows any) (*common.PageInfo, error) {
	if !c.Request.URL.Query().Has("p") && !c.Request.URL.Query().Has("page_size") {
		page, _ := strconv.Atoi(c.Query("page"))
		page = min(100000, max(1, page))
		return nil, db.Order(order).Offset((page - 1) * 25).Limit(26).Find(rows).Error
	}
	page := common.GetPageQuery(c)
	page.Page = min(100000, max(1, page.Page))
	page.PageSize = max(1, page.PageSize)
	var total int64
	matches := db.Session(&gorm.Session{}).Select("1")
	err := model.DB.WithContext(c.Request.Context()).Table("(?) AS matches", matches).Count(&total).Error
	if err != nil {
		return nil, err
	}
	page.SetTotal(int(total))
	err = db.Order(order).Offset(page.GetStartIdx()).Limit(page.PageSize).Find(rows).Error
	return page, err
}

func respondPage(c *gin.Context, page *common.PageInfo, rows any, err error) {
	if page == nil {
		respond(c, rows, err)
		return
	}
	page.SetItems(rows)
	respond(c, page, err)
}

// Only match verdicts visible to this operator. The review may finish on
// another day, so the date filter belongs on the refusal alone.
func matchingVerdict(c *gin.Context) *gorm.DB {
	return visibleEvents(c).Table("extension_moderation_events AS ai").Select("1").
		Where("ai.kind = ? AND ai.verdict IN ? AND ai.request_id <> ''", "review", []string{"allow", "unsafe", "uncertain"}).
		Where("ai.user_id = extension_moderation_events.user_id AND ai.request_id = extension_moderation_events.request_id")
}

func records(c *gin.Context) {
	db := visibleEvents(c)
	if c.Query("view") == "sessions" {
		db = model.DB.WithContext(c.Request.Context()).Model(&engine.State{}).Where("scope <> ? OR expires_at > ?", "replay", time.Now().Unix())
	}
	if uid := c.Query("user"); uid != "" {
		id, err := strconv.Atoi(uid)
		if err != nil || id <= 0 {
			respond(c, nil, engine.ErrInvalid)
			return
		}
		db = db.Where("user_id = ?", id)
	}
	if username := c.Query("username"); username != "" {
		users := model.DB.WithContext(c.Request.Context()).Model(&model.User{}).Select("id").Where("username = ?", username)
		db = db.Where("user_id IN (?)", users)
	}
	switch c.Query("view") {
	case "sessions":
		var rows []struct {
			engine.State
			Username string `gorm:"-" json:"username"`
		}
		if c.Query("active") == "true" || c.GetInt("role") != common.RoleRootUser {
			db = db.Where("expires_at > ?", time.Now().Unix())
		}
		page, err := recordPage(c, db, "expires_at DESC, last_seen DESC, id", &rows)
		if err != nil {
			respond(c, nil, err)
			return
		}
		ids := make([]int, len(rows))
		for i := range rows {
			ids[i] = rows[i].UserID
		}
		names, err := recordUsernames(c.Request.Context(), ids)
		for i := range rows {
			rows[i].Username = names[rows[i].UserID]
		}
		respondPage(c, page, rows, err)
	case "users":
		var rows []struct {
			Username    string `gorm:"-" json:"username"`
			UserID      int    `json:"user_id"`
			Incidents   int64  `json:"incidents"`
			Refusals    int64  `json:"refusals"`
			Flagged     int64  `json:"flagged"`
			Sessions    int64  `json:"sessions"`
			Keys        int64  `gorm:"column:key_count" json:"keys"`
			TopCategory string `gorm:"-" json:"top_category"`
		}
		risks := db.Where("(kind = ? OR verdict = ?) AND review <> ?", "upstream", "unsafe", "false_positive")
		grouped := risks.Session(&gorm.Session{}).Select(`user_id, COUNT(DISTINCT request_id) AS incidents,
 COUNT(DISTINCT CASE WHEN kind = 'upstream' THEN request_id END) AS refusals,
 COUNT(DISTINCT CASE WHEN kind = 'review' AND verdict = 'unsafe' THEN request_id END) AS flagged,
 COUNT(DISTINCT session) AS sessions, COUNT(DISTINCT token_id) AS key_count`).Group("user_id")
		page, err := recordPage(c, grouped, "incidents DESC, user_id", &rows)
		if err != nil || len(rows) == 0 {
			respondPage(c, page, rows, err)
			return
		}
		ids := make([]int, len(rows))
		for i := range rows {
			ids[i] = rows[i].UserID
		}
		names, err := recordUsernames(c.Request.Context(), ids)
		if err != nil {
			respond(c, nil, err)
			return
		}
		var categories []struct {
			UserID   int
			Category string
		}
		err = risks.Where("user_id IN ? AND category <> ?", ids, "").Select("user_id, category, COUNT(DISTINCT request_id) AS hits").Group("user_id, category").Order("hits DESC, category").Scan(&categories).Error
		top := map[int]string{}
		for _, r := range categories {
			if top[r.UserID] == "" {
				top[r.UserID] = r.Category
			}
		}
		for i := range rows {
			rows[i].Username = names[rows[i].UserID]
			rows[i].TopCategory = top[rows[i].UserID]
		}
		respondPage(c, page, rows, err)
	default:
		if c.Query("view") == "upstream" {
			db = db.Where("kind = ?", "upstream")
			switch c.Query("ai_review") {
			case "reviewed":
				db = db.Where("EXISTS (?)", matchingVerdict(c))
			case "missing":
				db = db.Where("NOT EXISTS (?)", matchingVerdict(c))
			}
		}
		for _, key := range []string{"request_id", "category", "session", "mode", "action", "verdict", "severity", "review", "group_name", "model", "scope"} {
			if value := c.Query(key); value != "" {
				db = db.Where(key+" = ?", value)
			}
		}
		for key, condition := range map[string]string{"from": "created >= ?", "until": "created < ?"} {
			if raw := c.Query(key); raw != "" {
				value, err := strconv.ParseInt(raw, 10, 64)
				if err != nil || value < 0 {
					respond(c, nil, engine.ErrInvalid)
					return
				}
				db = db.Where(condition, value)
			}
		}
		eventRecords(c, db)
	}
}

type hourlyGroup struct {
	Latest           int64 `json:"-"`
	Duplicates       int64 `json:"duplicate_hits"`
	ReliableSessions int64 `json:"reliable_sessions"`
	Hits             int64 `json:"hits"`
	Sessions         int64 `json:"sessions"`
	FirstSeen        int64 `json:"first_seen"`
}

// Merge only the presentation. Each original event retains its own review,
// notification and release history. Holds and individual blocks stay separate.
func eventRecords(c *gin.Context, db *gorm.DB) {
	var events []engine.Event
	var page *common.PageInfo
	canRead, cutoff, err := excerptAccess(c)
	if err != nil {
		respond(c, nil, err)
		return
	}
	omit := []string{"evidence"}
	if !canRead {
		omit = append(omit, "excerpt", "reason")
	} else if c.Query("with_excerpt") == "true" {
		db = db.Where("created > ? AND excerpt <> '' AND excerpt <> '[]'", cutoff)
	}
	var byID map[int64]*hourlyGroup
	if c.Query("grouped") == "true" {
		var groups []hourlyGroup
		grouped := db.Select(`MAX(id) AS latest, COUNT(*) AS hits, COUNT(DISTINCT session) AS sessions, MIN(created) AS first_seen,
 COALESCE(SUM(duplicates),0) AS duplicates, COUNT(DISTINCT CASE WHEN reliable THEN session END) AS reliable_sessions`).
			Group("user_id, mode, kind, category, action, verdict, review, created - (created % 3600), CASE WHEN scope <> '' OR action = 'block' THEN id ELSE 0 END")
		page, err = recordPage(c, grouped, "latest DESC", &groups)
		if err != nil {
			respond(c, nil, err)
			return
		}
		ids := make([]int64, len(groups))
		byID = make(map[int64]*hourlyGroup, len(groups))
		for i := range groups {
			ids[i] = groups[i].Latest
			byID[ids[i]] = &groups[i]
		}
		err = visibleEvents(c).Where("id IN ?", ids).Omit(omit...).Order("id DESC").Find(&events).Error
	} else {
		page, err = recordPage(c, db.Omit(omit...), "id DESC", &events)
	}
	if err != nil {
		respond(c, nil, err)
		return
	}
	ids := make([]int, len(events))
	for i := range events {
		ids[i] = events[i].UserID
	}
	names, err := recordUsernames(c.Request.Context(), ids)
	rows := make([]eventRecord, len(events))
	for i, event := range events {
		rows[i] = eventRecord{Event: event, Username: names[event.UserID], hourlyGroup: byID[event.ID]}
		rows[i].present(canRead, cutoff, true)
	}
	respondPage(c, page, rows, err)
}

type gatewayDay struct {
	Day      int64 `json:"day"`
	Requests int64 `json:"requests"`
	Covered  int64 `json:"covered"`
}

// Attribute each request to its first log in the selected window. A retry can
// produce both error and consumption logs, and an async verdict can cross UTC midnight.
func gatewayCoverage(ctx context.Context, start, end int64) ([]gatewayDay, error) {
	if model.LOG_DB == nil {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	logs := model.LOG_DB.WithContext(ctx).Model(&model.Log{}).
		Select("request_id, MIN(created_at) AS logged").
		Where("created_at >= ? AND created_at < ? AND type IN ? AND request_id <> ''", start, end, []int{model.LogTypeConsume, model.LogTypeError}).
		Group("request_id")
	valid := model.DB.WithContext(ctx).Model(&engine.Event{}).Distinct("request_id").
		Where("created >= ? AND created < ? AND kind = ? AND verdict IN ? AND request_id <> ''", start, end, "review", []string{"allow", "unsafe", "uncertain"})
	days := make([]gatewayDay, 0, (end-start)/86400)
	if model.LOG_DB == model.DB {
		err := model.DB.WithContext(ctx).Table("(?) AS gateway", logs).
			Joins("LEFT JOIN (?) AS checked ON gateway.request_id = checked.request_id", valid).
			Select("logged - (logged % 86400) AS day, COUNT(*) AS requests, COUNT(checked.request_id) AS covered").
			Group("logged - (logged % 86400)").Order("day DESC").Scan(&days).Error
		return days, err
	}
	// A separate log database may use a different SQL dialect. Stream its
	// deduplicated IDs, keeping only the smaller set of checked IDs in memory.
	var ids []string
	if err := valid.Pluck("request_id", &ids).Error; err != nil {
		return nil, err
	}
	checked := make(map[string]bool, len(ids))
	for _, id := range ids {
		checked[id] = true
	}
	rows, err := logs.Rows()
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for day := end - 86400; day >= start; day -= 86400 {
		days = append(days, gatewayDay{Day: day})
	}
	for rows.Next() {
		var id string
		var logged int64
		if err := rows.Scan(&id, &logged); err != nil {
			return nil, err
		}
		day := &days[(end-1-logged)/86400]
		day.Requests++
		if checked[id] {
			day.Covered++
		}
	}
	return days, rows.Err()
}

func overview(c *gin.Context) {
	count, err := strconv.Atoi(c.DefaultQuery("days", "7"))
	if err != nil || count < 1 || count > 30 {
		respond(c, nil, engine.ErrInvalid)
		return
	}
	today := time.Now().UTC().Truncate(24 * time.Hour).Unix()
	start, end := today-int64(count-1)*86400, today+86400
	db := visibleEvents(c).Where("created >= ? AND created < ?", start, end)
	canRead, cutoff, err := excerptAccess(c)
	if err != nil {
		respond(c, nil, err)
		return
	}
	if !canRead {
		cutoff = end
	}
	type stats struct {
		Day              int64 `json:"day"`
		Reviews          int64 `json:"reviews"`
		Allowed          int64 `json:"allowed"`
		Blocked          int64 `json:"blocked"`
		Uncertain        int64 `json:"uncertain"`
		Attempts         int64 `json:"attempts"`
		Submitted        int64 `json:"submitted"`
		Excerpts         int64 `json:"excerpts"`
		Complete         int64 `json:"complete"`
		Refusals         int64 `json:"refusals"`
		ReviewedRefusals int64 `json:"reviewed_refusals"`
		BlockedRetries   int64 `json:"blocked_retries"`
		Risks            int64 `json:"risks"`
		Tokens           int64 `json:"tokens"`
		FalsePositives   int64 `json:"false_positives"`
		Reviewed         int64 `json:"reviewed"`
		Errors           int64 `json:"errors"`
		Partial          int64 `json:"partial"`
		Violations       int64 `json:"violations"`
		CheckedSessions  int64 `json:"checked_sessions"`
		FlaggedSessions  int64 `json:"flagged_sessions"`
	}
	var totals []stats
	err = db.Session(&gorm.Session{}).Select(`created - (created % 86400) AS day,
 COUNT(CASE WHEN kind='review' THEN 1 END) AS attempts,
 COUNT(CASE WHEN kind='review' AND reviewer <> '' THEN 1 END) AS submitted,
 COUNT(CASE WHEN kind='review' AND created > ? AND excerpt <> '' AND excerpt <> '[]' THEN 1 END) AS excerpts,
 COUNT(CASE WHEN kind='review' AND verdict='allow' THEN 1 END) AS allowed,
 COUNT(CASE WHEN kind='review' AND verdict='uncertain' THEN 1 END) AS uncertain,
 COUNT(CASE WHEN kind='denied' THEN 1 END) AS blocked,
 COUNT(CASE WHEN kind='review' AND partial='' AND verdict IN ('allow','unsafe','uncertain') THEN 1 END) AS complete,
 COUNT(CASE WHEN kind='review' AND verdict IN ('allow','unsafe','uncertain') THEN 1 END) AS reviews,
 COUNT(CASE WHEN kind='review' AND verdict NOT IN ('allow','unsafe','uncertain','uninspected') THEN 1 END) AS errors,
 COUNT(CASE WHEN kind='review' AND partial <> '' AND verdict IN ('allow','unsafe','uncertain') THEN 1 END) AS partial,
 COUNT(CASE WHEN verdict='unsafe' AND review <> 'false_positive' THEN 1 END) AS violations,
 COUNT(DISTINCT CASE WHEN kind='review' AND verdict IN ('allow','unsafe','uncertain') THEN session END) AS checked_sessions,
 COUNT(DISTINCT CASE WHEN verdict='unsafe' AND review <> 'false_positive' THEN session END) AS flagged_sessions,
 COUNT(CASE WHEN kind='upstream' THEN 1 END) AS refusals,
 COUNT(CASE WHEN kind='upstream' AND EXISTS (?) THEN 1 END) AS reviewed_refusals,
 COUNT(CASE WHEN kind='denied' AND scope='replay' THEN 1 END) AS blocked_retries,
 COUNT(DISTINCT CASE WHEN (verdict='unsafe' OR kind='upstream') AND review <> 'false_positive' THEN session END) AS risks,
 COALESCE(SUM(tokens),0) AS tokens, COUNT(CASE WHEN review='false_positive' THEN 1 END) AS false_positives,
 COUNT(CASE WHEN review <> '' THEN 1 END) AS reviewed`, cutoff, matchingVerdict(c)).Group("created - (created % 86400)").Scan(&totals).Error
	if err != nil {
		respond(c, nil, err)
		return
	}
	days := make([]stats, count)
	for i := range days {
		days[i].Day = today - int64(i)*86400
	}
	for _, total := range totals {
		days[(today-total.Day)/86400] = total
	}
	var distribution []struct {
		Category string `json:"category"`
		Action   string `json:"action"`
		Hits     int64  `json:"hits"`
	}
	err = db.Session(&gorm.Session{}).Select("category, action, COUNT(*) AS hits").Where("kind = ? AND verdict = ? AND review <> ?", "review", "unsafe", "false_positive").Group("category, action").Order("hits DESC, category, action").Find(&distribution).Error
	if err != nil {
		respond(c, nil, err)
		return
	}
	var failures []struct {
		Verdict string `json:"verdict"`
		Partial string `json:"partial"`
		Hits    int64  `json:"hits"`
	}
	err = db.Select("verdict, partial, COUNT(*) AS hits").Where("kind = ? AND verdict NOT IN ?", "review", []string{"allow", "unsafe", "uncertain"}).Group("verdict, partial").Order("hits DESC, verdict, partial").Find(&failures).Error
	data := gin.H{"days": days, "distribution": distribution, "failures": failures}
	if c.GetInt("role") == common.RoleRootUser {
		ctx := c.Request.Context()
		var sampling []engine.Sampling
		if err := model.DB.WithContext(ctx).Where("day >= ? AND day < ?", start, end).Order("day ASC").Find(&sampling).Error; err != nil {
			common.SysError("session moderation sampling totals unavailable")
		} else {
			data["sampling"] = sampling
		}
		gateway, loadErr := gatewayCoverage(ctx, start, end)
		if loadErr != nil {
			common.SysError("session moderation gateway coverage unavailable")
		} else {
			data["gateway"] = gateway
		}
		data["queue"] = service.ModerationStats()
		data["timings"] = service.ModerationTimings()
	}
	respond(c, data, err)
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
		status, message = model.SystemTaskStatusFailed, "Session moderation is temporarily unavailable"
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
	if err := db.Where("(last_seen < ? OR scope = ?) AND expires_at <= ?", now-86400, "replay", now).Delete(&engine.State{}).Error; err != nil {
		return err
	}
	if err := db.Where("day < ?", now-now%86400-int64(s.Retention-1)*86400).Delete(&engine.Sampling{}).Error; err != nil {
		return err
	}
	// An empty array marks a purged excerpt without retaining its contents.
	if err := db.Model(&engine.Event{}).Where("created <= ? AND ((excerpt <> '' AND excerpt <> '[]') OR evidence <> '' OR reason <> '')", s.ExcerptCutoff(now)).
		Updates(map[string]any{"excerpt": gorm.Expr("CASE WHEN excerpt <> '' THEN '[]' ELSE '' END"), "evidence": "", "reason": ""}).Error; err != nil {
		return err
	}
	active := db.Model(&engine.State{}).Select("1").Where("expires_at > ?", now).
		Where(`cause = extension_moderation_events.id OR (
 threshold > 1 AND user_id = extension_moderation_events.user_id
 AND (scope = 'user' OR (token_id = extension_moderation_events.token_id AND (scope = 'token' OR id = extension_moderation_events.session)))
 AND extension_moderation_events.counted = ? AND extension_moderation_events.id < cause
 AND extension_moderation_events.created > score_since AND extension_moderation_events.started > score_after)`, true)
	return db.Where("created < ? AND NOT EXISTS (?)", now-int64(s.Retention)*86400, active).Delete(&engine.Event{}).Error
}
