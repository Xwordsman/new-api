package studio

import (
	"bytes"
	"context"
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	taskdto "github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relay"
	relaydto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type Choice struct {
	Profile
	Group          string `json:"group"`
	Label          string `json:"group_label"`
	Operation      string `json:"operation,omitempty"`
	ReferenceVideo bool   `json:"reference_video,omitempty"`
}

// The index is the number of ordered reference images sent for this mode.
var videoModes = [...]string{"text", "image", "frames"}

func settingsFromContext(c *gin.Context) Settings {
	value, _ := c.Get("studio_settings")
	return value.(Settings)
}

func choices(c *gin.Context, onlyGroup, onlyModel string) ([]Choice, map[string][]int, error) {
	settings := settingsFromContext(c)
	userGroup := c.GetString("group")
	groups := service.GetUserUsableGroups(userGroup)
	configured := make(map[string]map[string]Profile)
	for _, profile := range settings.Profiles {
		if configured[profile.Model] == nil {
			configured[profile.Model] = make(map[string]Profile)
		}
		configured[profile.Model][profile.Kind] = profile
	}
	result := make([]Choice, 0)
	excluded := make(map[string][]int)
	groupList := make([]any, 0, len(groups))
	for group := range groups {
		if (onlyGroup == "" || onlyGroup == group) && service.IsUserSelectableGroup(userGroup, group) {
			groupList = append(groupList, group)
		}
	}
	if len(groupList) == 0 {
		return result, excluded, nil
	}
	var abilities []model.Ability
	q := model.DB.Where(clause.IN{Column: "group", Values: groupList}).Where("enabled = ?", true)
	if onlyModel != "" {
		q = q.Where("model = ?", onlyModel)
	}
	if err := q.Find(&abilities).Error; err != nil {
		return nil, nil, err
	}
	type modelGroup struct{ model, group string }
	available := make(map[modelGroup][]*model.Channel)
	channels := make(map[int]*model.Channel)
	for _, ability := range abilities {
		if _, loaded := channels[ability.ChannelId]; !loaded {
			channels[ability.ChannelId], _ = model.CacheGetChannel(ability.ChannelId)
		}
		if channel := channels[ability.ChannelId]; channel != nil && channel.Status == common.ChannelStatusEnabled {
			key := modelGroup{ability.Model, ability.Group}
			available[key] = append(available[key], channel)
		}
	}
	generation := jsplugin.DefaultRegistry.Generation()
	for key, groupChannels := range available {
		videoBindings := taskBindings(generation, operations["video"].path, key.model)
		for _, kind := range []string{"image", "video", "text", "vision", "speech"} {
			profile, explicit := configured[key.model][kind]
			if !explicit && (kind == "vision" || kind == "speech") {
				continue
			}
			if !explicit || profile.Automatic {
				profile = automaticProfile(key.model, kind, groupChannels, videoBindings)
			}
			var operation string
			var supported int
			var referenceVideo bool
			for _, op := range []string{"image", "edit", "video", "text", "responses", "vision", "speech"} {
				if operations[op].kind != kind {
					continue
				}
				bindings := videoBindings
				if op != "video" {
					bindings = taskBindings(generation, operations[op].path, key.model)
				}
				var blocked []int
				var referenceBlocked []int
				for _, channel := range groupChannels {
					if !servesOperation(channel, key.model, op, explicit, generation, bindings, videoBindings) {
						blocked = append(blocked, channel.Id)
					} else if op == "video" && profile.References > 0 && len(bindings) == 1 && bindings[0].Plugin.Meta.Key == "xai" {
						referenceVideo = true
						continue
					}
					if op == "video" {
						referenceBlocked = append(referenceBlocked, channel.Id)
					}
				}
				if onlyModel != "" {
					excluded[op] = blocked
					if op == "video" {
						excluded["reference-video"] = referenceBlocked
					}
				}
				if len(blocked) == len(groupChannels) {
					if op == "edit" {
						profile.References = 0
					}
					continue
				}
				if op != "edit" && len(groupChannels)-len(blocked) >= supported {
					operation = op
					supported = len(groupChannels) - len(blocked)
				}
			}
			if operation == "" {
				continue
			}
			result = append(result, Choice{Profile: profile, Group: key.group, Label: groups[key.group], Operation: operation, ReferenceVideo: referenceVideo})
		}
	}
	slices.SortFunc(result, func(a, b Choice) int {
		if cmp := strings.Compare(a.Model, b.Model); cmp != 0 {
			return cmp
		}
		if cmp := strings.Compare(a.Group, b.Group); cmp != 0 {
			return cmp
		}
		return strings.Compare(a.Kind, b.Kind)
	})
	return result, excluded, nil
}

func taskBindings(generation *jsplugin.RoutingGeneration, path, name string) []jsplugin.ProtocolBinding {
	if declared, ok := generation.CanonicalModel(name); ok {
		name = declared
	} else if alias, ok := model.ResolveTaskModelAlias(generation, name); ok {
		name = alias.Declared
	}
	return generation.LookupEndpointCandidates(http.MethodPost, path, name)
}

func channelBindsTask(channel *model.Channel, binding jsplugin.ProtocolBinding) bool {
	if channel.Type == constant.ChannelTypeTaskPlugin || channel.Type == constant.ChannelTypeNewAPI {
		return channel.GetSetting().BindsTaskPlugin(binding.Plugin.Meta.Key)
	}
	return slices.Contains(binding.Plugin.Meta.ChannelTypes, channel.Type)
}

func servesOperation(channel *model.Channel, name, operation string, configured bool, generation *jsplugin.RoutingGeneration, bindings, videoBindings []jsplugin.ProtocolBinding) bool {
	path := operations[operation].path
	if ok, _ := model.ChannelSatisfiesFilters(channel, name, []taskdto.ChannelFilter{{Kind: taskdto.FilterRequestPath, RequestPath: path}}); !ok {
		return false
	}
	// A video task may expose its result through Responses without supporting text generation.
	kind := operations[operation].kind
	if (kind == "text" || kind == "vision") && slices.ContainsFunc(videoBindings, func(binding jsplugin.ProtocolBinding) bool {
		return channelBindsTask(channel, binding)
	}) {
		return false
	}
	for _, candidate := range bindings {
		if channelBindsTask(channel, candidate) {
			return true
		}
	}
	if channel.Type == constant.ChannelTypeTaskPlugin {
		plugin, ok := jsplugin.DefaultRegistry.Get(channel.GetSetting().TaskPluginKey)
		if !ok || operation == "video" || !plugin.Meta.HasProviderPart() {
			return false
		}
		_, ok = plugin.Meta.RelayRoute(path, name)
		return ok
	}
	if operation == "video" {
		// Dedicated video channels can also use the task relay without a
		// shared endpoint, as long as their platform adaptor is active.
		if len(bindings) > 0 || !slices.Contains(common.GetEndpointTypesByChannelType(channel.Type, name), constant.EndpointTypeOpenAIVideo) {
			return false
		}
		_, active := relay.ResolveTaskPluginForPlatform(generation, constant.TaskPlatform(strconv.Itoa(channel.Type)))
		return active
	}
	if constant.IsAdvancedCustomChannel(channel.Type) {
		return true
	}
	endpoints := common.GetEndpointTypesByChannelType(channel.Type, name)
	image := slices.Contains(endpoints, constant.EndpointTypeImageGeneration)
	video := slices.Contains(endpoints, constant.EndpointTypeOpenAIVideo)
	compatible := slices.Contains([]int{constant.ChannelTypeOpenAI, constant.ChannelTypeAzure, constant.ChannelTypeNewAPI, constant.ChannelTypeSub2API}, channel.Type)
	switch operation {
	case "image", "edit":
		return image || configured && compatible
	case "speech":
		return configured && compatible
	case "text", "responses", "vision":
		lower := strings.ToLower(name)
		if image || video || (!configured && slices.ContainsFunc([]string{"embed", "tts", "whisper", "moderation", "rerank", "speech", "video", "imagen", "image", "realtime"}, func(part string) bool { return strings.Contains(lower, part) })) {
			return false
		}
		if path == "/v1/responses" {
			return slices.Contains(endpoints, constant.EndpointTypeOpenAIResponse) || configured && compatible
		}
		return slices.Contains(endpoints, constant.EndpointTypeOpenAI)
	default:
		return false
	}
}

func catalog(c *gin.Context) {
	models, _, err := choices(c, "", "")
	if err != nil {
		fail(c, 500, "Could not load studio models")
		return
	}
	common.ApiSuccess(c, gin.H{"models": models, "templates": settingsFromContext(c).Templates, "compose": composeAvailable()})
}

type generation struct {
	ID         string   `json:"id"`
	Model      string   `json:"model"`
	Group      string   `json:"group"`
	Prompt     string   `json:"prompt"`
	Source     string   `json:"source"`
	Size       string   `json:"size"`
	Quality    string   `json:"quality"`
	Seconds    string   `json:"seconds"`
	Count      int      `json:"count"`
	Voice      string   `json:"voice"`
	Speed      *float64 `json:"speed"`
	VideoMode  string   `json:"video_mode"`
	References []string `json:"references"`
	ParentID   string   `json:"parent_id"`
}

func validSize(s string) bool {
	width, height, ok := strings.Cut(s, "x")
	w, wErr := strconv.Atoi(width)
	h, hErr := strconv.Atoi(height)
	return ok && wErr == nil && hErr == nil && w > 0 && w <= 4096 && h > 0 && h <= 4096 && s == strconv.Itoa(w)+"x"+strconv.Itoa(h)
}

func RegisterGeneration(router *gin.Engine, pipelines map[string][]gin.HandlerFunc, videoProxy gin.HandlerFunc) {
	r := router.Group("/api"+route, middleware.RouteTag("relay"), middleware.BodyStorageCleanup(), middleware.UserAuth(), requireSession, middleware.DisableCache(), available,
		middleware.StrictSessionCookieOriginGuard(), middleware.SystemPerformanceCheck())
	generationLimit := middleware.StudioWorkflowRateLimit("generation", 60)
	for operation, pipeline := range pipelines {
		handlers := []gin.HandlerFunc{generationLimit, prepareGeneration(operation), service.AuditRequestProtection}
		r.POST("/generate/"+operation, append(handlers, pipeline...)...)
	}
	r.POST("/works/:id/archive", middleware.StudioWorkflowRateLimit("archive", 60), func(c *gin.Context) { archiveVideo(c, videoProxy) })
	localMediaLimit := middleware.UserCriticalRateLimit("studio-local-media")
	r.POST("/compose", localMediaLimit, compose)
	r.POST("/video-frames", localMediaLimit, videoFrames)
}

type operationInfo struct{ kind, path string }

var operations = map[string]operationInfo{
	"image":     {"image", "/v1/images/generations"},
	"edit":      {"image", "/v1/images/edits"},
	"video":     {"video", "/v1/videos"},
	"text":      {"text", "/v1/chat/completions"},
	"responses": {"text", "/v1/responses"},
	"vision":    {"vision", "/v1/responses"},
	"speech":    {"speech", "/v1/audio/speech"},
}

var activeGenerations = make(chan struct{}, 4)
var errInvalidParent = errors.New("invalid studio parent")

func prepareGeneration(operation string) gin.HandlerFunc {
	return func(c *gin.Context) {
		info := operations[operation]
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 128<<10)
		var in generation
		if common.DecodeJson(c.Request.Body, &in) != nil {
			fail(c, 400, "Invalid generation request")
			return
		}
		id, err := uuid.Parse(in.ID)
		in.Prompt = strings.TrimSpace(in.Prompt)
		if err != nil || id.Version() != 4 || id.String() != in.ID || in.Model == "" || in.Group == "" || in.Prompt == "" || len(in.Prompt) > 39000 || in.Count < 0 || in.Count > 4 || !slices.Contains([]string{"image", "video", "note", "cover", "comic", "canvas", "optimize"}, in.Source) {
			fail(c, 400, "Invalid generation request")
			return
		}
		if existing, err := ownedRun(c, in.ID); err == nil {
			if existing.Status == "deleted" {
				fail(c, 409, "This request has already been processed")
				return
			}
			c.Params = append(c.Params, gin.Param{Key: "id", Value: in.ID})
			getWork(c)
			c.Abort()
			return
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			fail(c, 500, "Could not load works")
			return
		}
		available, excluded, err := choices(c, in.Group, in.Model)
		if err != nil {
			fail(c, 500, "Could not load studio models")
			return
		}
		idx := slices.IndexFunc(available, func(choice Choice) bool {
			return choice.Kind == info.kind && choice.Model == in.Model && choice.Group == in.Group && (choice.Operation == operation || operation == "edit" && choice.References > 0)
		})
		if idx < 0 {
			fail(c, 403, "Model is not available in this group")
			return
		}
		profile := available[idx].Profile
		if in.ParentID != "" && (in.Source != "note" || info.kind != "image") {
			fail(c, 400, "Invalid generation request")
			return
		}
		references := len(in.References)
		supportedReferences := references <= profile.References
		if operation == "video" && len(profile.VideoModes) > 0 {
			supportedReferences = references < len(videoModes) && slices.Contains(profile.VideoModes, videoModes[references])
		}
		if in.VideoMode == "references" {
			supportedReferences = operation == "video" && available[idx].ReferenceVideo && references >= 1 && references <= min(profile.References, 4)
			if in.Size != "" {
				w, h, _ := strings.Cut(in.Size, "x")
				width, _ := strconv.Atoi(w)
				height, _ := strconv.Atoi(h)
				supportedReferences = supportedReferences && width > 0 && height > 0 && min(width, height) < 1080
			}
		} else if in.VideoMode != "" {
			supportedReferences = false
		}
		if in.Count > max(profile.MaxImages, 1) || !supportedReferences ||
			(in.Speed != nil && (operation != "speech" || *in.Speed < 0.25 || *in.Speed > 4)) ||
			((operation == "edit") != (info.kind == "image" && len(in.References) > 0)) ||
			(info.kind == "speech" && in.Voice == "") || (info.kind == "vision" && len(in.References) == 0) ||
			(in.Size != "" && !slices.Contains(profile.Sizes, in.Size)) ||
			(in.Quality != "" && !slices.Contains(profile.Qualities, in.Quality)) ||
			(in.Seconds != "" && !slices.Contains(profile.Seconds, in.Seconds)) ||
			(in.Voice != "" && !slices.Contains(profile.Voices, in.Voice)) {
			fail(c, 400, "Unsupported model parameters")
			return
		}
		select {
		case activeGenerations <- struct{}{}:
			defer func() { <-activeGenerations }()
		default:
			fail(c, 429, "The studio is busy. Try again shortly.")
			return
		}
		body, contentType, err := buildRequest(c, operation, in)
		if err != nil {
			fail(c, 400, "Invalid reference image or parameters")
			return
		}
		run := Run{ID: in.ID, UserID: c.GetInt("id"), Kind: info.kind, Status: "running", Model: in.Model, Group: in.Group, Prompt: in.Prompt, Source: in.Source, ParentID: in.ParentID,
			Parameters: &Parameters{Size: in.Size, Quality: in.Quality, Seconds: in.Seconds, Count: in.Count, ReferenceIDs: in.References}}
		start := model.DB.WithContext(c.Request.Context())
		if run.ParentID == "" {
			err = start.Create(&run).Error
		} else {
			// The parent and its children must be checked and written under the
			// same lock used when deleting a note.
			err = start.Transaction(func(tx *gorm.DB) error {
				if err := lockOwner(tx, run.UserID); err != nil {
					return err
				}
				var parent Run
				err := tx.Where(&Run{ID: run.ParentID, UserID: run.UserID, Kind: "text", Source: "note", Status: "completed"}).First(&parent).Error
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return errInvalidParent
				}
				if err != nil {
					return err
				}
				return tx.Create(&run).Error
			})
		}
		if errors.Is(err, errInvalidParent) {
			fail(c, 400, "Invalid generation request")
			return
		}
		if err != nil {
			fail(c, 409, "This request could not be started")
			return
		}
		originalRequest := c.Request
		ctx, cancelRelay := context.WithTimeout(context.WithoutCancel(originalRequest.Context()), 10*time.Minute)
		defer cancelRelay()
		c.Request = originalRequest.Clone(ctx)
		defer func() { c.Request = originalRequest }()
		c.Request.Body = io.NopCloser(bytes.NewReader(body))
		c.Request.ContentLength = int64(len(body))
		c.Request.GetBody = nil
		c.Request.TransferEncoding = nil
		c.Request.Header.Set("Content-Type", contentType)
		c.Request.Header.Del("Content-Encoding")
		c.Request.Header.Del("Content-Length")
		c.Request.Header.Del("Authorization")
		c.Request.Header.Del("Cookie")
		c.Request.URL = &url.URL{Path: info.path}
		c.Request.RequestURI = info.path
		common.SetContextKey(c, constant.ContextKeyUsingGroup, in.Group)
		userSettings, _ := common.GetContextKeyType[relaydto.UserSetting](c, constant.ContextKeyUserSetting)
		userSettings.BillingPreference = "wallet_only"
		common.SetContextKey(c, constant.ContextKeyUserSetting, userSettings)
		_ = middleware.SetupContextForToken(c, &model.Token{UserId: run.UserID, Group: in.Group, Name: "creation-studio", UnlimitedQuota: true})
		common.SetContextKey(c, constant.ContextKeySessionRelay, true)
		constraint := operation
		if in.VideoMode == "references" {
			constraint = "reference-video"
		}
		if len(excluded[constraint]) != 0 {
			service.GetChannelConstraints(c).AddFilter(taskdto.ChannelFilter{Kind: taskdto.FilterExcludedChannels, ChannelIDs: excluded[constraint]})
		}
		original := c.Writer
		capture := newCapture(original, 72<<20)
		c.Writer = capture
		defer func() { c.Writer = original }()
		c.Next()
		c.Writer = original
		status := capture.Status()
		if !capture.Written() || status < 200 || status >= 300 {
			_ = model.DB.Model(&run).Update("status", "failed").Error
			if capture.limitExceeded {
				fail(c, 502, "Generation failed")
				return
			}
			if status < 400 {
				status = 502
			}
			var result struct {
				Error struct {
					Message string `json:"message"`
				} `json:"error"`
			}
			_ = common.Unmarshal(capture.body.Bytes(), &result)
			if result.Error.Message != "" {
				fail(c, status, result.Error.Message)
				return
			}
			fail(c, status, "Generation failed")
			return
		}
		ctx, cancel := context.WithTimeout(context.WithoutCancel(c.Request.Context()), 3*time.Minute)
		defer cancel()
		run.Status = "completed"
		if capture.limitExceeded || recordResult(ctx, &run, capture.body.Bytes()) != nil {
			run.Status = "unavailable"
		}
		updated := model.DB.WithContext(ctx).Model(&run).Where("status = ?", "running").Updates(map[string]any{"status": run.Status, "task_id": run.TaskID, "text": run.Text})
		if updated.Error != nil || updated.RowsAffected != 1 {
			if updated.Error == nil {
				for _, blob := range run.Media {
					if model.DB.Delete(&blob).Error == nil {
						removeBlob(blob)
					}
				}
			}
			fail(c, 500, "Could not save work")
			return
		}
		common.ApiSuccess(c, run)
	}
}

func buildRequest(c *gin.Context, operation string, in generation) ([]byte, string, error) {
	data := map[string]any{"model": in.Model}
	jsonVideo := false
	if operation == "video" && len(in.References) > 0 {
		bindings := taskBindings(jsplugin.DefaultRegistry.Generation(), operations[operation].path, in.Model)
		// DashScope accepts the image as a URL or a data URL, rather than a file part.
		alibaba := len(bindings) == 1 && bindings[0].Plugin.Meta.Key == "alibaba"
		jsonVideo = len(in.References) > 1 || alibaba || in.VideoMode == "references"
		if jsonVideo {
			images := make([]string, 0, len(in.References))
			for _, id := range in.References {
				image, err := referenceDataURL(c, id)
				if err != nil {
					return nil, "", err
				}
				images = append(images, image)
			}
			if in.VideoMode == "references" {
				data["metadata"] = map[string][]string{"reference_images": images}
			} else if len(images) == 2 && len(bindings) == 1 && bindings[0].Plugin.Meta.Key == "kling" {
				data["image"] = images[0]
				data["metadata"] = map[string]string{"image_tail": images[1]}
			} else {
				data["images"] = images
			}
		}
	}
	if operation == "vision" {
		content := []map[string]string{{"type": "input_text", "text": in.Prompt}}
		for _, id := range in.References {
			imageURL, err := referenceDataURL(c, id)
			if err != nil {
				return nil, "", err
			}
			content = append(content, map[string]string{"type": "input_image", "image_url": imageURL})
		}
		data["input"] = []map[string]any{{"role": "user", "content": content}}
		body, err := common.Marshal(data)
		return body, "application/json", err
	} else if operation == "text" || operation == "responses" {
		if operation == "responses" {
			data["input"] = in.Prompt
		} else {
			data["messages"] = []map[string]string{{"role": "user", "content": in.Prompt}}
		}
	} else if operation == "speech" {
		data["input"], data["voice"], data["response_format"] = in.Prompt, in.Voice, "mp3"
		if in.Speed != nil {
			data["speed"] = *in.Speed
		}
	} else {
		data["prompt"] = in.Prompt
		if in.Size != "" {
			data["size"] = in.Size
		}
		if in.Quality != "" {
			data["quality"] = in.Quality
		}
		if in.Seconds != "" {
			data["seconds"] = in.Seconds
		}
		if in.Count > 0 && operation != "video" {
			data["n"] = in.Count
		}
	}
	if len(in.References) == 0 || jsonVideo {
		body, err := common.Marshal(data)
		return body, "application/json", err
	}
	if operation != "edit" && operation != "video" {
		return nil, "", errors.New("reference not supported")
	}
	var body bytes.Buffer
	multi := multipart.NewWriter(&body)
	for key, value := range data {
		field, ok := value.(string)
		if !ok {
			field = strconv.Itoa(in.Count)
		}
		if err := multi.WriteField(key, field); err != nil {
			return nil, "", err
		}
	}
	for _, id := range in.References {
		blob, err := ownedBlob(c, id)
		if err != nil || !strings.HasPrefix(blob.Mime, "image/") || blob.Size > maxImageBytes {
			return nil, "", errors.New("invalid reference")
		}
		field := "image"
		if operation == "edit" && len(in.References) > 1 {
			field = "image[]"
		}
		if operation == "video" {
			field = "input_reference"
		}
		extension := strings.TrimPrefix(blob.Mime, "image/")
		headers := make(textproto.MIMEHeader)
		headers.Set("Content-Disposition", mime.FormatMediaType("form-data", map[string]string{"name": field, "filename": "reference." + extension}))
		headers.Set("Content-Type", blob.Mime)
		part, err := multi.CreatePart(headers)
		if err != nil {
			return nil, "", err
		}
		file, err := os.Open(blobPath(blob))
		if err != nil {
			return nil, "", err
		}
		_, err = io.Copy(part, io.LimitReader(file, maxImageBytes+1))
		_ = file.Close()
		if err != nil {
			return nil, "", err
		}
	}
	if err := multi.Close(); err != nil {
		return nil, "", err
	}
	return body.Bytes(), multi.FormDataContentType(), nil
}

type captureWriter struct {
	gin.ResponseWriter
	status, size, limit int
	header              http.Header
	body                bytes.Buffer
	limitExceeded       bool
}

func newCapture(w gin.ResponseWriter, limit int) *captureWriter {
	return &captureWriter{ResponseWriter: w, status: 200, size: -1, limit: limit, header: make(http.Header)}
}
func (w *captureWriter) Header() http.Header { return w.header }
func (w *captureWriter) Status() int         { return w.status }
func (w *captureWriter) Size() int           { return w.size }
func (w *captureWriter) Written() bool       { return w.size >= 0 }
func (w *captureWriter) WriteHeader(code int) {
	if !w.Written() {
		w.status = code
	}
}
func (w *captureWriter) WriteHeaderNow() {
	if !w.Written() {
		w.size = 0
	}
}
func (w *captureWriter) Flush()                            { w.WriteHeaderNow() }
func (w *captureWriter) WriteString(s string) (int, error) { return w.Write([]byte(s)) }
func (w *captureWriter) Write(p []byte) (int, error) {
	w.WriteHeaderNow()
	w.size += len(p)
	if w.size > w.limit {
		w.limitExceeded = true
		return len(p), nil
	}
	return w.body.Write(p)
}

func recordResult(ctx context.Context, run *Run, body []byte) error {
	if run.Kind == "speech" {
		blob, err := saveBlob(ctx, run.UserID, run.ID, bytes.NewReader(body), maxImageBytes, "audio")
		if err == nil {
			run.Media = []Blob{blob}
		}
		return err
	}
	var data struct {
		ID     string `json:"id"`
		TaskID string `json:"task_id"`
		Data   []struct {
			Base64 string `json:"b64_json"`
			URL    string `json:"url"`
		} `json:"data"`
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Output []struct {
			Content []struct {
				Text string `json:"text"`
			} `json:"content"`
		} `json:"output"`
	}
	if err := common.Unmarshal(body, &data); err != nil {
		return err
	}
	switch run.Kind {
	case "image":
		for _, result := range data.Data[:min(len(data.Data), 4)] {
			blob, err := archiveImage(ctx, *run, result.Base64, result.URL)
			if err == nil {
				run.Media = append(run.Media, blob)
			}
		}
		if len(run.Media) == 0 {
			return errors.New("no image output was saved")
		}
	case "video":
		run.TaskID = common.GetStringIfEmpty(data.ID, data.TaskID)
		if run.TaskID == "" || len(run.TaskID) > 255 {
			run.TaskID = ""
			return errors.New("no video task was returned")
		}
		run.Status = "queued"
	case "text", "vision":
		if len(data.Choices) > 0 {
			run.Text = data.Choices[0].Message.Content
		}
		if run.Text == "" {
			var text strings.Builder
			for _, output := range data.Output {
				for _, content := range output.Content {
					text.WriteString(content.Text)
				}
			}
			run.Text = text.String()
		}
		if run.Text == "" {
			return errors.New("no text was returned")
		}
		if len(run.Text) > 60000 {
			run.Text = strings.ToValidUTF8(run.Text[:60000], "")
		}
	}
	return nil
}

func archiveVideo(c *gin.Context, videoProxy gin.HandlerFunc) {
	work, err := ownedRun(c, c.Param("id"))
	if err != nil || work.Kind != "video" || work.Status == "deleted" {
		fail(c, 404, "Work not found")
		return
	}
	if work.Status != "queued" && work.Status != "archiving" {
		getWork(c)
		return
	}
	task, exists, err := model.GetByTaskId(work.UserID, work.TaskID)
	if err != nil {
		fail(c, 500, "Could not load works")
		return
	}
	if !exists {
		_ = model.DB.Model(&work).Where("status IN ?", []string{"queued", "archiving"}).Update("status", "unavailable").Error
		getWork(c)
		return
	}
	if task.Status == model.TaskStatusFailure {
		_ = model.DB.Model(&work).Where("status IN ?", []string{"queued", "archiving"}).Update("status", "failed").Error
		getWork(c)
		return
	}
	if task.Status != model.TaskStatusSuccess {
		getWork(c)
		return
	}
	claimed := model.DB.Model(&Run{}).Where("id = ? AND (status = ? OR (status = ? AND updated_at < ?))", work.ID, "queued", "archiving", common.GetTimestamp()-300).Update("status", "archiving")
	if claimed.Error != nil || claimed.RowsAffected != 1 {
		getWork(c)
		return
	}
	status := "queued"
	defer func() { _ = model.DB.Model(&work).Where("status = ?", "archiving").Update("status", status).Error }()
	ctx, cancel := context.WithTimeout(context.WithoutCancel(c.Request.Context()), 3*time.Minute)
	defer cancel()
	file, err := os.CreateTemp("", "studio-video-*")
	if err != nil {
		fail(c, 500, "Could not save work")
		return
	}
	defer os.Remove(file.Name())
	defer file.Close()
	writer := &mediaCapture{ResponseRecorder: httptest.NewRecorder(), file: file, remaining: maxVideoBytes}
	inner, _ := gin.CreateTestContext(writer)
	inner.Request, _ = http.NewRequestWithContext(ctx, http.MethodGet, "/v1/videos/"+url.PathEscape(work.TaskID)+"/content", nil)
	inner.Request.Host = c.Request.Host
	inner.Set("id", work.UserID)
	inner.Params = gin.Params{{Key: "task_id", Value: work.TaskID}}
	videoProxy(inner)
	if writer.Code == http.StatusGone || writer.Code == http.StatusNotFound || writer.remaining < 0 {
		status, work.Status = "unavailable", "unavailable"
		common.ApiSuccess(c, work)
		return
	}
	if writer.Code != http.StatusOK {
		fail(c, 502, "Could not save video")
		return
	}
	if _, err = file.Seek(0, io.SeekStart); err != nil {
		fail(c, 502, "Could not save video")
		return
	}
	blob, err := saveBlob(ctx, work.UserID, work.ID, file, maxVideoBytes, "video")
	if errors.Is(err, errInvalidMedia) || errors.Is(err, errStudioStorageFull) {
		status, work.Status = "unavailable", "unavailable"
		common.ApiSuccess(c, work)
		return
	}
	if err != nil {
		fail(c, 502, "Could not save video")
		return
	}
	status, work.Status, work.Media = "completed", "completed", []Blob{blob}
	common.ApiSuccess(c, work)
}

type mediaCapture struct {
	*httptest.ResponseRecorder
	file      *os.File
	remaining int64
}

func (w *mediaCapture) Write(p []byte) (int, error) {
	w.remaining -= int64(len(p))
	if w.remaining < 0 {
		return 0, errors.New("media exceeds studio size limit")
	}
	return w.file.Write(p)
}
