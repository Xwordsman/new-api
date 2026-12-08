package router

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/extensions"
	capacity "github.com/QuantumNous/new-api/extensions/concurrency/policy"
	"github.com/QuantumNous/new-api/extensions/requestprotection/policy"
	"github.com/QuantumNous/new-api/extensions/studio"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm/clause"
)

func TestStudioSessionWalletAndWorkOwnership(t *testing.T) {
	gin.SetMode(gin.TestMode)
	t.Setenv("STUDIO_MEDIA_DIR", t.TempDir())
	oldPath, oldMaster, oldCache, oldRedis, oldBatch, oldLog := common.SQLitePath, common.IsMasterNode, common.MemoryCacheEnabled, common.RedisEnabled, common.BatchUpdateEnabled, common.LogConsumeEnabled
	oldDB, oldLogDB := model.DB, model.LOG_DB
	oldMainType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
	t.Cleanup(func() {
		common.SQLitePath, common.IsMasterNode, common.MemoryCacheEnabled, common.RedisEnabled, common.BatchUpdateEnabled, common.LogConsumeEnabled = oldPath, oldMaster, oldCache, oldRedis, oldBatch, oldLog
		model.DB, model.LOG_DB = oldDB, oldLogDB
		common.SetDatabaseTypes(oldMainType, oldLogType)
	})
	common.SQLitePath = t.TempDir() + "/studio.db"
	common.IsMasterNode, common.MemoryCacheEnabled, common.RedisEnabled, common.BatchUpdateEnabled, common.LogConsumeEnabled = true, true, false, false, true
	t.Setenv("SQL_DSN", os.Getenv("STUDIO_TEST_DSN"))
	t.Setenv("LOG_SQL_DSN", os.Getenv("STUDIO_TEST_LOG_DSN"))
	require.NoError(t, model.InitDB())
	mainDB, err := model.DB.DB()
	require.NoError(t, err)
	t.Cleanup(func() { _ = mainDB.Close() })
	require.NoError(t, extensions.Migrate(model.DB))
	require.NoError(t, model.InitLogDB())
	if model.LOG_DB != model.DB {
		logDB, err := model.LOG_DB.DB()
		require.NoError(t, err)
		t.Cleanup(func() { _ = logDB.Close() })
	}
	require.NoError(t, extensions.Migrate(model.DB))
	require.NoError(t, i18n.Init())
	ratio_setting.InitRatioSettings()
	service.InitHttpClient()
	upstream := newFakeUpstream(t)
	const imageData = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+xZH0AAAAASUVORK5CYII="
	upstream.respond = func(w http.ResponseWriter, _ int, request capturedRequest) {
		w.Header().Set("Content-Type", "application/json")
		if strings.HasSuffix(request.URL, "/video-synthesis") {
			_, _ = io.WriteString(w, `{"output":{"task_id":"simulated-video-task","task_status":"PENDING"}}`)
			return
		}
		if strings.Contains(request.Body, "reject upstream") {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = io.WriteString(w, `{"error":{"message":"upstream refused this request"}}`)
			return
		}
		if request.URL == "/v1/chat/completions" {
			writeChat(w, request)
			return
		}
		_, _ = io.WriteString(w, `{"data":[{"b64_json":"`+imageData+`"}]}`)
	}
	user := model.User{Username: "studio-" + uuid.NewString()[:12], AffCode: uuid.NewString()[:8], Group: "default", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AuthVersion: 1, Quota: 50_000_000}
	other := model.User{Username: "studio-" + uuid.NewString()[:12], AffCode: uuid.NewString()[:8], Group: "default", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AuthVersion: 1, Quota: 50_000_000}
	require.NoError(t, model.DB.Create(&user).Error)
	require.NoError(t, model.DB.Create(&other).Error)
	t.Cleanup(func() {
		_ = model.DB.Where("user_id IN ?", []int{user.Id, other.Id}).Delete(&model.UserSession{}).Error
		_ = model.DB.Delete(&model.User{}, []int{user.Id, other.Id}).Error
	})
	channel := model.Channel{Type: constant.ChannelTypeOpenAI, Name: "studio-validation", Key: "simulated-upstream", Status: common.ChannelStatusEnabled, Models: "gpt-image-1,gpt-image-2,gpt-4o-mini", Group: "default", BaseURL: &upstream.URL}
	require.NoError(t, channel.Insert())
	t.Cleanup(func() {
		_ = model.DB.Where("channel_id = ?", channel.Id).Delete(&model.Ability{}).Error
		_ = model.DB.Delete(&channel).Error
	})
	model.InitChannelCache()
	require.NoError(t, model.DB.Save(&model.Option{Key: "CreationStudioSettings", Value: `{"enabled":true,"profiles":[{"model":"gpt-image-1","kind":"image","sizes":["1024x1024"],"max_images":2,"references":1},{"model":"gpt-image-2","kind":"image","automatic":true}]}`}).Error)
	access, err := service.CreateLoginSession(user.Id, "studio-test", "127.0.0.1", "studio-test")
	require.NoError(t, err)
	viewer, err := service.CreateLoginSession(other.Id, "studio-test", "127.0.0.1", "studio-test")
	require.NoError(t, err)
	api := gin.New()
	api.Use(middleware.RequestId())
	studio.RegisterRoutes(api.Group("/api"))
	SetStudioRouter(api)
	const base = "/api/extensions/studio"
	sendRaw := func(method, path, token, contentType string, body []byte) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, "http://studio.example"+base+path, bytes.NewReader(body))
		req.Header.Set("Content-Type", contentType)
		req.Header.Set("Origin", "http://studio.example")
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		resp := httptest.NewRecorder()
		api.ServeHTTP(resp, req)
		return resp
	}
	send := func(method, path, token string, data any) *httptest.ResponseRecorder {
		t.Helper()
		body, err := common.Marshal(data)
		require.NoError(t, err)
		return sendRaw(method, path, token, "application/json", body)
	}
	quota := func() int {
		t.Helper()
		var stored model.User
		require.NoError(t, model.DB.Select("quota").First(&stored, user.Id).Error)
		return stored.Quota
	}
	assert.Equal(t, http.StatusUnauthorized, send(http.MethodGet, "/catalog", "", nil).Code)
	t.Run("queue is scoped to the authenticated account", func(t *testing.T) {
		common.OptionMapRWMutex.Lock()
		oldOptions := common.OptionMap
		common.OptionMap = map[string]string{capacity.OptionKey: `{"enabled":true,"default_user_limit":4,"queue_timeout_ms":30000,"max_queued_per_user":2}`}
		common.OptionMapRWMutex.Unlock()
		t.Cleanup(func() {
			common.OptionMapRWMutex.Lock()
			common.OptionMap = oldOptions
			common.OptionMapRWMutex.Unlock()
		})
		store, err := capacity.CurrentStore()
		require.NoError(t, err)
		ctx := t.Context()
		account := "user:" + strconv.Itoa(user.Id)
		resources := []capacity.Resource{{Name: account, Limit: 4}, {Name: "wait:" + account, Limit: 2}}
		lease := uuid.NewString()
		ok, err := store.Acquire(ctx, resources, lease, time.Minute)
		require.NoError(t, err)
		require.True(t, ok)
		t.Cleanup(func() { _ = store.Release(ctx, resources, lease) })
		require.Equal(t, http.StatusUnauthorized, send(http.MethodGet, "/queue", "", nil).Code)
		readQueue := func(path, token string) capacity.UserQueueStatus {
			resp := send(http.MethodGet, path, token, nil)
			require.Equal(t, http.StatusOK, resp.Code, resp.Body.String())
			assert.Contains(t, resp.Header().Get("Cache-Control"), "no-store")
			var result struct {
				Data capacity.UserQueueStatus `json:"data"`
			}
			require.NoError(t, common.Unmarshal(resp.Body.Bytes(), &result))
			return result.Data
		}
		assert.Equal(t, capacity.UserQueueStatus{Enabled: true, Running: 1, Queued: 1, UserLimit: 4}, readQueue("/queue", access.AccessToken))
		assert.Equal(t, capacity.UserQueueStatus{Enabled: true, UserLimit: 4}, readQueue("/queue?user_id="+strconv.Itoa(user.Id), viewer.AccessToken))
		require.NoError(t, store.Release(ctx, resources, lease))
		assert.Equal(t, capacity.UserQueueStatus{Enabled: true, UserLimit: 4}, readQueue("/queue", access.AccessToken))
	})
	models := send(http.MethodGet, "/catalog", access.AccessToken, nil)
	require.Equal(t, http.StatusOK, models.Code, models.Body.String())
	require.Contains(t, models.Body.String(), "gpt-image-1")
	t.Run("video task models stay out of text and vision", func(t *testing.T) {
		const name = "grok-imagine-video"
		videoChannel := model.Channel{Type: constant.ChannelTypeXai, Name: "studio-grok-validation", Key: "simulated-upstream", Status: common.ChannelStatusEnabled, Models: name, Group: "default", BaseURL: &upstream.URL}
		require.NoError(t, videoChannel.Insert())
		t.Cleanup(func() {
			_ = model.DB.Where("channel_id = ?", videoChannel.Id).Delete(&model.Ability{}).Error
			_ = model.DB.Delete(&videoChannel).Error
			model.InitChannelCache()
		})
		model.InitChannelCache()
		option := model.Option{Key: "CreationStudioSettings"}
		require.NoError(t, model.DB.First(&option).Error)
		previousSettings := option.Value
		t.Cleanup(func() { require.NoError(t, model.DB.Model(&option).Update("value", previousSettings).Error) })
		require.NoError(t, model.DB.Model(&option).Update("value", `{"enabled":true,"profiles":[{"model":"grok-imagine-video","kind":"vision"}]}`).Error)
		response := send(http.MethodGet, "/catalog", access.AccessToken, nil)
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		var available struct {
			Data struct{ Models []studio.Choice }
		}
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &available))
		var videoOperations []string
		var chatOperations []string
		for _, choice := range available.Data.Models {
			switch choice.Model {
			case name:
				videoOperations = append(videoOperations, choice.Operation)
			case "gpt-4o-mini":
				chatOperations = append(chatOperations, choice.Operation)
			}
		}
		assert.Equal(t, []string{"video"}, videoOperations)
		assert.Equal(t, []string{"text"}, chatOperations)
		before := len(upstream.captured())
		for _, op := range []string{"responses", "vision"} {
			input := map[string]any{"id": uuid.NewString(), "model": name, "group": "default", "source": "note", "prompt": "Write a hiking note"}
			assert.Equal(t, http.StatusForbidden, send(http.MethodPost, "/generate/"+op, access.AccessToken, input).Code)
		}
		assert.Len(t, upstream.captured(), before)
	})
	id := uuid.NewString()
	input := map[string]any{"id": id, "model": "gpt-image-1", "group": "default", "prompt": "A teacup on a table", "source": "image", "size": "1024x1024", "count": 1}
	before := quota()
	input["group"] = "private-studio-test"
	assert.Equal(t, http.StatusForbidden, send(http.MethodPost, "/generate/image", access.AccessToken, input).Code)
	input["group"] = "default"
	resp := send(http.MethodPost, "/generate/image", access.AccessToken, input)
	require.Equal(t, http.StatusOK, resp.Code, resp.Body.String())
	var result struct {
		Data studio.Run `json:"data"`
	}
	require.NoError(t, common.Unmarshal(resp.Body.Bytes(), &result))
	require.Equal(t, "completed", result.Data.Status)
	require.Len(t, result.Data.Media, 1)
	require.NotNil(t, result.Data.Parameters)
	assert.Equal(t, "1024x1024", result.Data.Parameters.Size)
	charged := quota()
	require.Less(t, charged, before)
	var log model.Log
	require.NoError(t, model.LOG_DB.Where("user_id = ? AND type = ?", user.Id, model.LogTypeConsume).Last(&log).Error)
	assert.EqualValues(t, before-charged, log.Quota)
	assert.Equal(t, "default", log.Group)
	assert.Equal(t, http.StatusOK, send(http.MethodPost, "/generate/image", access.AccessToken, input).Code)
	assert.Len(t, upstream.captured(), 1)
	assert.Equal(t, charged, quota())
	assert.Equal(t, http.StatusNotFound, send(http.MethodGet, "/works/"+id, viewer.AccessToken, nil).Code)
	assert.Equal(t, http.StatusNotFound, send(http.MethodGet, "/media/"+result.Data.Media[0].ID, viewer.AccessToken, nil).Code)
	assert.Equal(t, "image/png", send(http.MethodGet, "/media/"+result.Data.Media[0].ID, access.AccessToken, nil).Header().Get("Content-Type"))
	assert.Equal(t, http.StatusOK, send(http.MethodDelete, "/works/"+id, access.AccessToken, nil).Code)
	assert.Equal(t, http.StatusConflict, send(http.MethodPost, "/generate/image", access.AccessToken, input).Code)
	assert.Equal(t, charged, quota())
	input["id"], input["prompt"] = uuid.NewString(), "reject upstream"
	assert.Equal(t, http.StatusBadRequest, send(http.MethodPost, "/generate/image", access.AccessToken, input).Code)
	require.EventuallyWithT(t, func(c *assert.CollectT) {
		var stored model.User
		if assert.NoError(c, model.DB.Select("quota").First(&stored, user.Id).Error) {
			assert.Equal(c, charged, stored.Quota)
		}
	}, 5*time.Second, 10*time.Millisecond)

	t.Run("protection blocks before dispatch and debit", func(t *testing.T) {
		service.InstallRequestProtection()
		s := policy.Defaults()
		s.Enabled, s.Mode = true, "enforce"
		value, err := common.Marshal(s)
		require.NoError(t, err)
		option := model.Option{Key: policy.SettingsKey, Value: string(value)}
		require.NoError(t, model.DB.Save(&option).Error)
		t.Cleanup(func() { _ = model.DB.Delete(&option).Error })
		input["id"], input["prompt"] = uuid.NewString(), "dsh-purge"
		calls := len(upstream.captured())
		response := send(http.MethodPost, "/generate/image", access.AccessToken, input)
		assert.GreaterOrEqual(t, response.Code, 400, response.Body.String())
		assert.Len(t, upstream.captured(), calls)
		assert.Equal(t, charged, quota())
		var event policy.Event
		require.NoError(t, model.DB.Where("user_id = ?", user.Id).Last(&event).Error)
		assert.Equal(t, "block", event.Decision)
	})

	t.Run("note illustrations and reference recovery", func(t *testing.T) {
		png, err := base64.StdEncoding.DecodeString(imageData)
		require.NoError(t, err)
		upload := sendRaw(http.MethodPost, "/media", access.AccessToken, "image/png", png)
		require.Equal(t, http.StatusOK, upload.Code, upload.Body.String())
		var reference struct{ Data studio.Blob }
		require.NoError(t, common.Unmarshal(upload.Body.Bytes(), &reference))
		note := uuid.NewString()
		response := send(http.MethodPost, "/generate/text", access.AccessToken, map[string]any{"id": note, "model": "gpt-4o-mini", "group": "default", "source": "note", "prompt": "Write a note about hiking"})
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		input["id"], input["prompt"], input["source"], input["parent_id"], input["references"] = uuid.NewString(), "Add a trail illustration", "note", note, []string{reference.Data.ID}
		assert.Equal(t, http.StatusBadRequest, send(http.MethodPost, "/generate/edit", viewer.AccessToken, input).Code)
		response = send(http.MethodPost, "/generate/edit", access.AccessToken, input)
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		var edit struct{ Data studio.Run }
		response = send(http.MethodGet, "/works/"+input["id"].(string), access.AccessToken, nil)
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &edit))
		require.Len(t, edit.Data.References, 1)
		assert.Equal(t, reference.Data.ID, edit.Data.References[0].ID)
		var parent struct{ Data studio.Run }
		response = send(http.MethodGet, "/works/"+note, access.AccessToken, nil)
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &parent))
		assert.NotEmpty(t, parent.Data.Text)
		require.Len(t, parent.Data.Media, 1)
		assert.Equal(t, edit.Data.Media, parent.Data.Media)
	})
	t.Run("video modes gate requests and send ordered frames", func(t *testing.T) {
		const name = "wan2.2-kf2v-flash"
		previousPrices := ratio_setting.ModelPrice2JSONString()
		prices := ratio_setting.GetModelPriceCopy()
		prices[name] = 0.01
		fixturePrices, err := common.Marshal(prices)
		require.NoError(t, err)
		t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(previousPrices)) })
		require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(string(fixturePrices)))
		videoChannel := model.Channel{Type: constant.ChannelTypeAli, Name: "studio-video-validation", Key: "simulated-upstream", Status: common.ChannelStatusEnabled, Models: name, Group: "default", BaseURL: &upstream.URL}
		require.NoError(t, videoChannel.Insert())
		t.Cleanup(func() {
			_ = model.DB.Where("channel_id = ?", videoChannel.Id).Delete(&model.Ability{}).Error
			_ = model.DB.Delete(&videoChannel).Error
			model.InitChannelCache()
		})
		model.InitChannelCache()
		option := model.Option{Key: "CreationStudioSettings"}
		require.NoError(t, model.DB.First(&option).Error)
		previousSettings := option.Value
		t.Cleanup(func() { require.NoError(t, model.DB.Model(&option).Update("value", previousSettings).Error) })
		require.NoError(t, model.DB.Model(&option).Update("value", `{"enabled":true,"profiles":[{"model":"wan2.2-kf2v-flash","kind":"video","automatic":true}]}`).Error)
		catalog := send(http.MethodGet, "/catalog", access.AccessToken, nil)
		require.Equal(t, http.StatusOK, catalog.Code, catalog.Body.String())
		var available struct {
			Data struct{ Models []studio.Choice }
		}
		require.NoError(t, common.Unmarshal(catalog.Body.Bytes(), &available))
		require.Contains(t, available.Data.Models, studio.Choice{Profile: studio.Profile{Model: name, Kind: "video", Automatic: true, MaxImages: 1, References: 2, VideoModes: []string{"frames"}, Sizes: []string{"832x480", "1280x720", "1920x1080"}, Seconds: []string{"5"}}, Group: "default", Label: service.GetUserUsableGroups("default")["default"], Operation: "video"})
		ids := make([]string, 0, 2)
		encoded := make([]string, 0, 2)
		for _, pixel := range []color.RGBA{{R: 255, A: 255}, {B: 255, A: 255}} {
			pic := image.NewRGBA(image.Rect(0, 0, 1, 1))
			pic.SetRGBA(0, 0, pixel)
			var buf bytes.Buffer
			require.NoError(t, png.Encode(&buf, pic))
			response := sendRaw(http.MethodPost, "/media", access.AccessToken, "image/png", buf.Bytes())
			require.Equal(t, http.StatusOK, response.Code, response.Body.String())
			var saved struct{ Data studio.Blob }
			require.NoError(t, common.Unmarshal(response.Body.Bytes(), &saved))
			ids = append(ids, saved.Data.ID)
			encoded = append(encoded, "data:image/png;base64,"+base64.StdEncoding.EncodeToString(buf.Bytes()))
		}
		before := len(upstream.captured())
		input := map[string]any{"id": uuid.NewString(), "model": name, "group": "default", "source": "video", "prompt": "Move from red to blue", "size": "1280x720", "seconds": "5"}
		for _, refs := range [][]string{nil, ids[:1]} {
			input["references"] = refs
			response := send(http.MethodPost, "/generate/video", access.AccessToken, input)
			require.Equal(t, http.StatusBadRequest, response.Code, response.Body.String())
		}
		require.Len(t, upstream.captured(), before)
		input["references"] = ids
		response := send(http.MethodPost, "/generate/video", access.AccessToken, input)
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		var generated struct{ Data studio.Run }
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &generated))
		assert.Equal(t, "queued", generated.Data.Status)
		require.NotEmpty(t, generated.Data.TaskID)
		t.Cleanup(func() { _ = model.DB.Where("task_id = ?", generated.Data.TaskID).Delete(&model.Task{}).Error })
		requests := upstream.captured()
		require.Len(t, requests, before+1)
		var submitted struct {
			Input      map[string]string
			Parameters struct {
				Duration   int
				Resolution string
			}
		}
		require.NoError(t, common.Unmarshal([]byte(requests[before].Body), &submitted))
		assert.Equal(t, encoded[0], submitted.Input["first_frame_url"])
		assert.Equal(t, encoded[1], submitted.Input["last_frame_url"])
		assert.Equal(t, 5, submitted.Parameters.Duration)
		assert.Equal(t, "720P", submitted.Parameters.Resolution)
	})

	t.Run("projects stay private", func(t *testing.T) {
		path := "/projects/" + uuid.NewString()
		project := studio.Project{Kind: "canvas", Name: "Test canvas", State: `{"nodes":[],"edges":[]}`}
		assert.Equal(t, http.StatusOK, send(http.MethodPut, path, access.AccessToken, project).Code)
		assert.Equal(t, http.StatusNotFound, send(http.MethodGet, path, viewer.AccessToken, nil).Code)
		assert.Equal(t, http.StatusConflict, send(http.MethodPut, path, viewer.AccessToken, project).Code)
		response := send(http.MethodGet, path, access.AccessToken, nil)
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		var saved struct{ Data studio.Project }
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &saved))
		assert.Equal(t, project.State, saved.Data.State)
		assert.Equal(t, http.StatusOK, send(http.MethodDelete, path, access.AccessToken, nil).Code)
		assert.Equal(t, http.StatusNotFound, send(http.MethodGet, path, access.AccessToken, nil).Code)
	})

	t.Run("gallery parameters come from the selected model", func(t *testing.T) {
		response := send(http.MethodGet, "/catalog", access.AccessToken, nil)
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		var available struct {
			Data struct{ Models []studio.Choice }
		}
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &available))
		profiles := make(map[string]studio.Profile)
		for _, choice := range available.Data.Models {
			if choice.Kind == "image" && choice.Group == "default" {
				profiles[choice.Model] = choice.Profile
			}
		}
		assert.Equal(t, []string{"1024x1024"}, profiles["gpt-image-1"].Sizes)
		assert.Equal(t, 2, profiles["gpt-image-1"].MaxImages)
		automatic := profiles["gpt-image-2"]
		assert.Contains(t, automatic.Sizes, "2048x1152")
		assert.Contains(t, automatic.Qualities, "high")
		assert.Equal(t, 4, automatic.MaxImages)
		request := map[string]any{"id": uuid.NewString(), "model": "gpt-image-2", "group": "default", "source": "image", "prompt": "A teacup on a table", "size": "2048x1152", "quality": "unsupported"}
		before := len(upstream.captured())
		response = send(http.MethodPost, "/generate/image", access.AccessToken, request)
		assert.Equal(t, http.StatusBadRequest, response.Code, response.Body.String())
		assert.Len(t, upstream.captured(), before)
		request["quality"] = "high"
		response = send(http.MethodPost, "/generate/image", access.AccessToken, request)
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		requests := upstream.captured()
		require.Len(t, requests, before+1)
		var submitted map[string]any
		require.NoError(t, common.Unmarshal([]byte(requests[before].Body), &submitted))
		assert.Equal(t, "2048x1152", submitted["size"])
		assert.Equal(t, "high", submitted["quality"])
	})

	t.Run("archive a video and compose with subtitles", func(t *testing.T) {
		ffmpeg := "ffmpeg"
		if dir := os.Getenv("STUDIO_FFMPEG_DIR"); dir != "" {
			ffmpeg = filepath.Join(dir, ffmpeg)
		}
		if _, err := exec.LookPath(ffmpeg); err != nil {
			t.Skip("FFmpeg is not installed")
		}
		file := filepath.Join(t.TempDir(), "clip.mp4")
		out, err := exec.Command(ffmpeg, "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=64x64:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", file).CombinedOutput()
		require.NoError(t, err, string(out))
		video, err := os.ReadFile(file)
		require.NoError(t, err)
		task := model.Task{TaskID: "studio-" + uuid.NewString(), UserId: user.Id, Status: model.TaskStatusSuccess}
		task.PrivateData.ResultURL = "data:video/mp4;base64," + base64.StdEncoding.EncodeToString(video)
		require.NoError(t, model.DB.Create(&task).Error)
		t.Cleanup(func() { _ = model.DB.Delete(&task).Error })
		work := studio.Run{ID: uuid.NewString(), TaskID: task.TaskID, UserID: user.Id, Kind: "video", Status: "queued", Source: "video"}
		require.NoError(t, model.DB.Create(&work).Error)
		path := "/works/" + work.ID + "/archive"
		assert.Equal(t, http.StatusNotFound, send(http.MethodPost, path, viewer.AccessToken, nil).Code)
		response := send(http.MethodPost, path, access.AccessToken, nil)
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		var saved struct{ Data studio.Run }
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &saved))
		require.Equal(t, "completed", saved.Data.Status, response.Body.String())
		require.Len(t, saved.Data.Media, 1)
		assert.Equal(t, video, send(http.MethodGet, "/media/"+saved.Data.Media[0].ID, access.AccessToken, nil).Body.Bytes())
		response = sendRaw(http.MethodPost, "/video-frames", access.AccessToken, "video/mp4", video)
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		var frames struct{ Data []studio.Blob }
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &frames))
		require.Len(t, frames.Data, 4)
		clip := map[string]string{"video": saved.Data.Media[0].ID, "caption": "A blue frame"}
		clips := map[string]any{"name": "Recorded preview", "clips": []any{clip, clip}}
		assert.Equal(t, http.StatusBadRequest, send(http.MethodPost, "/compose", viewer.AccessToken, clips).Code)
		response = send(http.MethodPost, "/compose", access.AccessToken, clips)
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &saved))
		require.Len(t, saved.Data.Media, 1)
		assert.Equal(t, "video/mp4", saved.Data.Media[0].Mime)
	})
	t.Cleanup(func() {
		for _, table := range []string{"studio_blobs", "studio_runs", "studio_projects", "studio_owners"} {
			_ = model.DB.Table(table).Where(clause.IN{Column: "user_id", Values: []any{user.Id, other.Id}}).Delete(map[string]any{}).Error
		}
	})
}
