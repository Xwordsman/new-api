package studio

import (
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/extensions/concurrency/policy"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const route = "/extensions/studio"
const optionKey = "CreationStudioSettings"

type Profile struct {
	Model      string   `json:"model"`
	Kind       string   `json:"kind"`
	Automatic  bool     `json:"automatic,omitempty"`
	Sizes      []string `json:"sizes"`
	Qualities  []string `json:"qualities"`
	Seconds    []string `json:"seconds"`
	MaxImages  int      `json:"max_images"`
	References int      `json:"references"`
	VideoModes []string `json:"video_modes,omitempty"`
	Voices     []string `json:"voices"`
}

type Template struct {
	Title    string `json:"title"`
	Category string `json:"category"`
	Source   string `json:"source"`
	Kind     string `json:"kind"`
	Prompt   string `json:"prompt"`
	Image    string `json:"image"`
	Size     string `json:"size"`
	Quality  string `json:"quality"`
}

type Settings struct {
	Enabled   bool       `json:"enabled"`
	Profiles  []Profile  `json:"profiles"`
	Templates []Template `json:"templates"`
}

// An accepted run has one server-side record, including when the client loses
// its connection before seeing the response. Repeating an ID never recharges.
type Run struct {
	ID         string      `json:"id" gorm:"type:varchar(36);primaryKey"`
	UserID     int         `json:"-" gorm:"index:idx_studio_work_owner,priority:1"`
	CreatedAt  int64       `json:"created_at" gorm:"index:idx_studio_work_owner,priority:2"`
	UpdatedAt  int64       `json:"updated_at"`
	Kind       string      `json:"kind" gorm:"type:varchar(16)"`
	Status     string      `json:"status" gorm:"type:varchar(16)"`
	Model      string      `json:"model" gorm:"type:varchar(255)"`
	Group      string      `json:"group" gorm:"type:varchar(64)"`
	Prompt     string      `json:"prompt" gorm:"type:text"`
	Source     string      `json:"source" gorm:"type:varchar(32)"`
	TaskID     string      `json:"task_id,omitempty" gorm:"type:varchar(255)"`
	ParentID   string      `json:"parent_id,omitempty" gorm:"type:varchar(36);index"`
	Text       string      `json:"text,omitempty" gorm:"type:text"`
	Parameters *Parameters `json:"parameters,omitempty" gorm:"serializer:json;type:text"`
	Media      []Blob      `json:"media" gorm:"-"`
	References []Blob      `json:"references,omitempty" gorm:"-"`
}

type Parameters struct {
	Size         string   `json:"size,omitempty"`
	Quality      string   `json:"quality,omitempty"`
	Seconds      string   `json:"seconds,omitempty"`
	Count        int      `json:"count,omitempty"`
	ReferenceIDs []string `json:"reference_ids,omitempty"`
}

type Blob struct {
	ID        string `json:"id" gorm:"type:varchar(36);primaryKey"`
	UserID    int    `json:"-" gorm:"index"`
	RunID     string `json:"-" gorm:"type:varchar(36);index"`
	CreatedAt int64  `json:"-"`
	Mime      string `json:"mime" gorm:"type:varchar(64)"`
	Size      int64  `json:"size"`
}

type Project struct {
	ID        string `json:"id" gorm:"type:varchar(36);primaryKey"`
	UserID    int    `json:"-" gorm:"index"`
	Kind      string `json:"kind" gorm:"type:varchar(16)"`
	Name      string `json:"name" gorm:"type:varchar(240)"`
	State     string `json:"state" gorm:"type:text"`
	UpdatedAt int64  `json:"updated_at"`
}

// Owner serializes studio mutations for one user across gateway processes.
type ownerLock struct {
	UserID int `gorm:"primaryKey;autoIncrement:false"`
}

func Migrate(db *gorm.DB) error     { return db.AutoMigrate(&Run{}, &Blob{}, &Project{}, &ownerLock{}) }
func (Run) TableName() string       { return "studio_runs" }
func (Blob) TableName() string      { return "studio_blobs" }
func (Project) TableName() string   { return "studio_projects" }
func (ownerLock) TableName() string { return "studio_owners" }

func lockOwner(tx *gorm.DB, userID int) error {
	return tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "user_id"}}, DoUpdates: clause.AssignmentColumns([]string{"user_id"})}).Create(&ownerLock{UserID: userID}).Error
}

var errWorkInProgress = errors.New("work is still in progress")

func getSettings(db *gorm.DB) (Settings, error) {
	var settings Settings
	var option model.Option
	err := db.Where(clause.Eq{Column: "key", Value: optionKey}).First(&option).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return settings, nil
	}
	if err != nil {
		return settings, err
	}
	return settings, common.UnmarshalJsonStr(option.Value, &settings)
}

func Enabled(db *gorm.DB) (bool, error) {
	settings, err := getSettings(db)
	return settings.Enabled, err
}

func fail(c *gin.Context, status int, message string) {
	common.ApiErrorStatus(c, status, common.NewMessage(message))
	c.Abort()
}

func requireSession(c *gin.Context) {
	if _, ok := middleware.GetSessionAuthIdentity(c); !ok {
		fail(c, http.StatusUnauthorized, "Please sign in again")
	}
}

func available(c *gin.Context) {
	settings, err := getSettings(model.DB)
	if err != nil || !settings.Enabled {
		fail(c, http.StatusServiceUnavailable, "Creation studio is disabled")
		return
	}
	c.Set("studio_settings", settings)
}

func RegisterRoutes(api *gin.RouterGroup) {
	users := api.Group(route, middleware.UserAuth(), requireSession, middleware.DisableCache(), available)
	users.GET("/catalog", catalog)
	users.GET("/queue", queueStatus)
	users.GET("/works", listWorks)
	users.GET("/works/:id", getWork)
	users.GET("/media/:id", serveMedia)
	users.GET("/projects", listProjects)
	users.GET("/projects/:id", getProject)
	writes := users.Group("", middleware.StrictSessionCookieOriginGuard(), middleware.UserCriticalRateLimit("creation-studio"))
	writes.POST("/media", upload)
	writes.DELETE("/media/:id", deleteUpload)
	writes.DELETE("/works/:id", deleteWork)
	users.PUT("/projects/:id", middleware.StrictSessionCookieOriginGuard(), middleware.StudioWorkflowRateLimit("drafts", 120), putProject)
	writes.DELETE("/projects/:id", deleteProject)
	admin := api.Group(route, middleware.RootAuth(), requireSession, middleware.DisableCache())
	admin.GET("/settings", func(c *gin.Context) {
		settings, err := getSettings(model.DB)
		if err != nil {
			fail(c, 500, "Could not load studio settings")
			return
		}
		common.ApiSuccess(c, settings)
	})
	admin.PUT("/settings", middleware.StrictSessionCookieOriginGuard(), middleware.UserCriticalRateLimit("studio-settings"), putSettings)
}

func queueStatus(c *gin.Context) {
	status, err := policy.CurrentUserQueue(c.Request.Context(), c.GetInt("id"), common.GetContextKeyString(c, constant.ContextKeyUserGroup))
	if err != nil {
		fail(c, http.StatusServiceUnavailable, "Concurrency management is temporarily unavailable")
		return
	}
	common.ApiSuccess(c, status)
}

func putSettings(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 256<<10)
	var settings Settings
	if common.DecodeJson(c.Request.Body, &settings) != nil || len(settings.Profiles) > 200 || len(settings.Templates) > 100 {
		fail(c, 400, "Invalid studio settings")
		return
	}
	for i, p := range settings.Profiles {
		if !slices.Contains([]string{"image", "video", "text", "vision", "speech"}, p.Kind) || strings.TrimSpace(p.Model) == "" || len(p.Model) > 255 {
			fail(c, 400, "Invalid studio settings")
			return
		}
		if p.Automatic {
			settings.Profiles[i] = Profile{Model: p.Model, Kind: p.Kind, Automatic: true}
			continue
		}
		if p.References < 0 || p.References > 4 || (p.Kind == "video" && p.References > 2) || (p.Kind == "vision" && (p.References < 1 || p.References > 2)) || (p.Kind == "speech" && len(p.Voices) == 0) || p.MaxImages < 0 || p.MaxImages > 4 {
			fail(c, 400, "Invalid studio settings")
			return
		}
		if (p.Kind != "video" && len(p.VideoModes) > 0) || len(p.VideoModes) > 3 || slices.ContainsFunc(p.VideoModes, func(mode string) bool {
			return !slices.Contains(videoModes[:], mode)
		}) {
			fail(c, 400, "Invalid studio settings")
			return
		}
		for _, size := range p.Sizes {
			if !validSize(size) {
				fail(c, 400, "Invalid studio settings")
				return
			}
		}
		for _, seconds := range p.Seconds {
			n, err := strconv.Atoi(seconds)
			if err != nil || n < 1 || n > 60 {
				fail(c, 400, "Invalid studio settings")
				return
			}
		}
	}
	for _, template := range settings.Templates {
		if strings.TrimSpace(template.Title) == "" || strings.TrimSpace(template.Prompt) == "" || !slices.Contains([]string{"image", "video", "note", "cover"}, template.Kind) || (template.Image != "" && !publicPreviewURL(template.Image)) {
			fail(c, 400, "Invalid studio settings")
			return
		}
	}
	payload, err := common.Marshal(settings)
	if err != nil || model.UpdateOption(optionKey, string(payload)) != nil {
		fail(c, 500, "Could not save studio settings")
		return
	}
	common.ApiSuccess(c, settings)
}

func ownedRun(c *gin.Context, id string) (Run, error) {
	var out Run
	err := model.DB.Where(&Run{ID: id, UserID: c.GetInt("id")}).First(&out).Error
	return out, err
}

func listWorks(c *gin.Context) {
	var works []Run
	page, _ := strconv.Atoi(c.Query("page"))
	q := model.DB.Where("user_id = ? AND status <> ? AND (parent_id = ? OR parent_id IS NULL)", c.GetInt("id"), "deleted", "")
	if kind := c.Query("kind"); kind != "" {
		q = q.Where("kind = ?", kind)
	}
	if source := c.Query("source"); source != "" {
		q = q.Where("source = ?", source)
	}
	if term := strings.TrimSpace(c.Query("search")); term != "" && len(term) <= 256 {
		q = q.Where("LOWER(prompt) LIKE ?", "%"+strings.ToLower(term)+"%")
	}
	if err := q.Order("created_at DESC, id DESC").Offset(min(max(page, 0), 1000) * 24).Limit(25).Find(&works).Error; err != nil {
		fail(c, 500, "Could not load works")
		return
	}
	more := len(works) > 24
	if more {
		works = works[:24]
	}
	if err := populateWorks(c, works); err != nil {
		fail(c, 500, "Could not load works")
		return
	}
	common.ApiSuccess(c, gin.H{"items": works, "more": more})
}

func getWork(c *gin.Context) {
	work, err := ownedRun(c, c.Param("id"))
	if err != nil || work.Status == "deleted" {
		fail(c, 404, "Work not found")
		return
	}
	works := []Run{work}
	if err := populateWorks(c, works); err != nil {
		fail(c, 500, "Could not load works")
		return
	}
	common.ApiSuccess(c, works[0])
}

func populateWorks(c *gin.Context, works []Run) error {
	if len(works) == 0 {
		return nil
	}
	ids := make([]string, 0, len(works))
	var refs []string
	for i := range works {
		work := &works[i]
		ids = append(ids, work.ID)
		if work.Parameters != nil {
			refs = append(refs, work.Parameters.ReferenceIDs...)
		}
	}
	var children []Run
	db := model.DB.WithContext(c.Request.Context())
	owner := c.GetInt("id")
	if err := db.Select("id", "parent_id").Where("user_id = ? AND parent_id IN ? AND status = ?", owner, ids, "completed").Find(&children).Error; err != nil {
		return err
	}
	parents := make(map[string]string, len(children))
	for _, child := range children {
		parents[child.ID] = child.ParentID
		ids = append(ids, child.ID)
	}
	var media []Blob
	q := db.Where("user_id = ?", owner)
	if len(refs) > 0 {
		q = q.Where("(run_id IN ? OR id IN ?)", ids, refs)
	} else {
		q = q.Where("run_id IN ?", ids)
	}
	if err := q.Order("created_at, id").Find(&media).Error; err != nil {
		return err
	}
	byRun := make(map[string][]Blob)
	byID := make(map[string]Blob)
	for _, blob := range media {
		runID := blob.RunID
		if parent := parents[runID]; parent != "" {
			runID = parent
		}
		byRun[runID] = append(byRun[runID], blob)
		byID[blob.ID] = blob
	}
	for i := range works {
		work := &works[i]
		work.Media = byRun[work.ID]
		if work.Parameters != nil {
			for _, id := range work.Parameters.ReferenceIDs {
				if blob, ok := byID[id]; ok {
					work.References = append(work.References, blob)
				}
			}
		}
		if work.Status == "running" && work.UpdatedAt < common.GetTimestamp()-900 {
			work.Status = "unavailable"
		}
	}
	return nil
}

func deleteWork(c *gin.Context) {
	work, err := ownedRun(c, c.Param("id"))
	if err != nil {
		fail(c, 404, "Work not found")
		return
	}
	var media []Blob
	err = model.DB.WithContext(c.Request.Context()).Transaction(func(tx *gorm.DB) error {
		if err := lockOwner(tx, work.UserID); err != nil {
			return err
		}
		var related []Run
		if err := tx.Select("id", "status", "updated_at").Where("user_id = ? AND (id = ? OR parent_id = ?)", work.UserID, work.ID, work.ID).Find(&related).Error; err != nil {
			return err
		}
		ids := make([]string, 0, len(related))
		for _, item := range related {
			if item.Status == "running" && item.UpdatedAt >= common.GetTimestamp()-900 || item.Status == "queued" || item.Status == "archiving" {
				return errWorkInProgress
			}
			ids = append(ids, item.ID)
		}
		q := tx.Where("user_id = ? AND run_id IN ?", work.UserID, ids)
		if err := q.Find(&media).Error; err != nil {
			return err
		}
		if err := q.Delete(&Blob{}).Error; err != nil {
			return err
		}
		// Keep the request ID as a tombstone so deleting a work cannot allow a replay.
		return tx.Model(&Run{}).Where("user_id = ? AND id IN ?", work.UserID, ids).Updates(map[string]any{"status": "deleted", "prompt": "", "text": "", "task_id": "", "parameters": nil}).Error
	})
	if errors.Is(err, errWorkInProgress) {
		fail(c, 409, "Work is still in progress")
		return
	}
	if err != nil {
		fail(c, 500, "Could not delete work")
		return
	}
	for _, blob := range media {
		removeBlob(blob)
	}
	common.ApiSuccess(c, nil)
}

func listProjects(c *gin.Context) {
	var projects []Project
	if err := model.DB.Select("id", "kind", "name", "updated_at").Where("user_id = ?", c.GetInt("id")).Order("updated_at DESC, id DESC").Limit(100).Find(&projects).Error; err != nil {
		fail(c, 500, "Could not load projects")
		return
	}
	common.ApiSuccess(c, projects)
}

func projectID(c *gin.Context) (string, bool) {
	id, err := uuid.Parse(c.Param("id"))
	return id.String(), err == nil && id.Version() == 4 && id.String() == c.Param("id")
}

func putProject(c *gin.Context) {
	id, ok := projectID(c)
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 128<<10)
	var project Project
	if !ok || common.DecodeJson(c.Request.Body, &project) != nil || !slices.Contains([]string{"comic", "canvas"}, project.Kind) || len(project.State) > 60<<10 || len(project.Name) > 240 || strings.TrimSpace(project.Name) == "" {
		fail(c, 400, "Invalid project")
		return
	}
	var state struct {
		Scenes []struct{ ID, Notes, Caption, Image, Video, Speech string }
		Nodes  []struct {
			ID       string
			Position *struct{ X, Y float64 }
			Data     *struct {
				Kind, Title, Label, Prompt, Choice, Work string
				Refs                                     []Blob
			}
		}
		Edges []struct{ ID, Source, Target string }
	}
	if common.UnmarshalJsonStr(project.State, &state) != nil || len(state.Scenes) > 10 || len(state.Nodes) > 24 || len(state.Edges) > 48 {
		fail(c, 400, "Invalid project")
		return
	}
	for _, node := range state.Nodes {
		if node.ID == "" || node.Position == nil || node.Data == nil || !slices.Contains([]string{"text", "vision", "image", "video", "speech"}, node.Data.Kind) || len(node.Data.Refs) > 4 {
			fail(c, 400, "Invalid project")
			return
		}
	}
	project.ID, project.UserID = id, c.GetInt("id")
	updated := model.DB.Model(&Project{}).Where("id = ? AND user_id = ? AND kind = ?", id, project.UserID, project.Kind).Updates(map[string]any{"name": project.Name, "state": project.State, "updated_at": common.GetTimestamp()})
	if updated.Error != nil || (updated.RowsAffected == 0 && model.DB.Create(&project).Error != nil) {
		var same Project
		if updated.Error != nil || model.DB.Where("id = ? AND user_id = ? AND kind = ?", id, project.UserID, project.Kind).First(&same).Error != nil || same.Name != project.Name || same.State != project.State {
			fail(c, 409, "Could not save project")
			return
		}
	}
	common.ApiSuccess(c, nil)
}

func getProject(c *gin.Context) {
	id, ok := projectID(c)
	var project Project
	if !ok || model.DB.Where("id = ? AND user_id = ?", id, c.GetInt("id")).First(&project).Error != nil {
		fail(c, 404, "Project not found")
		return
	}
	common.ApiSuccess(c, project)
}

func deleteProject(c *gin.Context) {
	id, ok := projectID(c)
	if !ok || model.DB.Where("id = ? AND user_id = ?", id, c.GetInt("id")).Delete(&Project{}).Error != nil {
		fail(c, 400, "Could not delete project")
		return
	}
	common.ApiSuccess(c, nil)
}
