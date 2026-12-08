package studio

import (
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

type clip struct {
	Video   string `json:"video"`
	Audio   string `json:"audio"`
	Caption string `json:"caption"`
}

type composition struct {
	Name    string              `json:"name"`
	Clips   []clip              `json:"clips"`
	Options *compositionOptions `json:"options"`
}

type compositionOptions struct {
	Ratio     string `json:"ratio"`
	Height    int    `json:"height"`
	FPS       int    `json:"fps"`
	Subtitles string `json:"subtitles"`
	Sound     string `json:"sound"`
}

var composeSlot = make(chan struct{}, 1)

func studioTool(name string) (string, error) {
	if dir := os.Getenv("STUDIO_FFMPEG_DIR"); dir != "" {
		absolute, err := filepath.Abs(filepath.Join(dir, name))
		if err != nil {
			return "", err
		}
		return exec.LookPath(absolute)
	}
	return exec.LookPath(name)
}

func composeAvailable() bool {
	_, ffmpegErr := studioTool("ffmpeg")
	_, ffprobeErr := studioTool("ffprobe")
	return ffmpegErr == nil && ffprobeErr == nil
}

func videoFrames(c *gin.Context) {
	ffmpeg, ffmpegErr := studioTool("ffmpeg")
	ffprobe, ffprobeErr := studioTool("ffprobe")
	if ffmpegErr != nil || ffprobeErr != nil {
		fail(c, 503, "Video composition is unavailable")
		return
	}
	select {
	case composeSlot <- struct{}{}:
		defer func() { <-composeSlot }()
	default:
		fail(c, 429, "The studio is busy. Try again shortly.")
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), time.Minute)
	defer cancel()
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxVideoBytes)
	video, err := saveBlob(ctx, c.GetInt("id"), "", c.Request.Body, maxVideoBytes, "video")
	if err != nil {
		fail(c, 400, "Could not extract video frames")
		return
	}
	defer func() {
		if model.DB.Delete(&video).Error == nil {
			removeBlob(video)
		}
	}()
	filename, err := filepath.Abs(blobPath(video))
	if err != nil {
		fail(c, 500, "Could not extract video frames")
		return
	}
	duration, err := mediaDuration(ctx, ffprobe, filename, video.Mime)
	if err != nil || duration > 120 {
		fail(c, 400, "Could not extract video frames")
		return
	}
	dir, err := os.MkdirTemp("", "studio-frames-*")
	if err != nil {
		fail(c, 500, "Could not extract video frames")
		return
	}
	defer os.RemoveAll(dir)
	frames := make([]Blob, 0, 4)
	for i := range 4 {
		at := strconv.FormatFloat(duration*float64(2*i+1)/8, 'f', 3, 64)
		name := fmt.Sprintf("frame-%d.jpg", i)
		if runFFmpeg(ctx, ffmpeg, dir, "-protocol_whitelist", "file", "-ss", at, "-f", mediaFormat(video.Mime), "-threads", "2", "-i", filename, "-map", "0:v:0", "-frames:v", "1", "-vf", "scale=960:960:force_original_aspect_ratio=decrease:force_divisible_by=2", "-threads", "1", name) != nil {
			continue
		}
		file, err := os.Open(filepath.Join(dir, name))
		if err != nil {
			continue
		}
		frame, err := saveBlob(ctx, video.UserID, "", file, 4<<20, "image")
		_ = file.Close()
		if err == nil {
			frames = append(frames, frame)
		}
	}
	if len(frames) == 0 {
		fail(c, 422, "Could not extract video frames")
		return
	}
	common.ApiSuccess(c, frames)
}

func compose(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 32<<10)
	var in composition
	if common.DecodeJson(c.Request.Body, &in) != nil || len(in.Clips) < 1 || len(in.Clips) > 10 || len(in.Name) > 240 {
		fail(c, 400, "Invalid clip list")
		return
	}
	options := compositionOptions{Ratio: "16:9", Height: 720, FPS: 24, Subtitles: "soft", Sound: "auto"}
	if in.Options != nil {
		options = *in.Options
	}
	if !slices.Contains([]string{"16:9", "9:16", "1:1", "4:3", "3:4", "21:9"}, options.Ratio) ||
		!slices.Contains([]int{720, 960, 1080, 1280, 1920}, options.Height) || !slices.Contains([]int{24, 25, 30}, options.FPS) ||
		!slices.Contains([]string{"burn", "soft", "none"}, options.Subtitles) || !slices.Contains([]string{"auto", "original", "mute"}, options.Sound) {
		fail(c, 400, "Invalid composition options")
		return
	}
	x, y, _ := strings.Cut(options.Ratio, ":")
	ratioWidth, _ := strconv.Atoi(x)
	ratioHeight, _ := strconv.Atoi(y)
	width, height := options.Height*ratioWidth/ratioHeight, options.Height
	// Keep extreme landscape ratios within a 4K frame without distorting them.
	if width > 3840 {
		width, height = 3840, 3840*ratioHeight/ratioWidth
	}
	width, height = width/2*2, height/2*2
	filter := fmt.Sprintf("scale=%d:%d:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=%d:%d:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=%d", width, height, width, height, options.FPS)
	select {
	case composeSlot <- struct{}{}:
		defer func() { <-composeSlot }()
	default:
		fail(c, 429, "The studio is busy. Try again shortly.")
		return
	}
	ffmpeg, err := studioTool("ffmpeg")
	if err != nil {
		fail(c, 503, "Video composition is unavailable")
		return
	}
	ffprobe, err := studioTool("ffprobe")
	if err != nil {
		fail(c, 503, "Video composition is unavailable")
		return
	}
	type segment struct {
		video, audio Blob
		caption      string
	}
	segments := make([]segment, 0, len(in.Clips))
	var totalBytes int64
	for _, source := range in.Clips {
		video, err := ownedBlob(c, source.Video)
		if err != nil || !strings.HasPrefix(video.Mime, "video/") || len(source.Caption) > 1500 {
			fail(c, 400, "Invalid clip list")
			return
		}
		item := segment{video: video, caption: source.Caption}
		if source.Audio != "" && options.Sound == "auto" {
			audio, err := ownedBlob(c, source.Audio)
			if err != nil || !strings.HasPrefix(audio.Mime, "audio/") {
				fail(c, 400, "Invalid clip list")
				return
			}
			item.audio = audio
		}
		totalBytes += item.video.Size + item.audio.Size
		segments = append(segments, item)
	}
	if totalBytes > 256<<20 {
		fail(c, 400, "Invalid clip list")
		return
	}
	dir, err := os.MkdirTemp("", "studio-compose-*")
	if err != nil {
		fail(c, 500, "Could not save work")
		return
	}
	defer os.RemoveAll(dir)
	ctx, cancel := context.WithTimeout(c.Request.Context(), 7*time.Minute)
	defer cancel()
	var list, subtitles strings.Builder
	elapsed := 0.0
	for i, item := range segments {
		video, err := filepath.Abs(blobPath(item.video))
		if err != nil {
			fail(c, 500, "Could not save work")
			return
		}
		duration, err := mediaDuration(ctx, ffprobe, video, item.video.Mime)
		if err != nil || duration > 60 || elapsed+duration > 300 {
			fail(c, 400, "Invalid clip list")
			return
		}
		inputFormat := mediaFormat(item.video.Mime)
		args := []string{"-protocol_whitelist", "file", "-f", inputFormat, "-i", video}
		if options.Sound == "mute" {
			args = append(args, "-map", "0:v:0", "-an")
		} else if item.audio.ID != "" {
			audio, err := filepath.Abs(blobPath(item.audio))
			if err != nil {
				fail(c, 500, "Could not save work")
				return
			}
			args = append(args, "-protocol_whitelist", "file", "-f", mediaFormat(item.audio.Mime), "-i", audio, "-map", "0:v:0", "-map", "1:a:0", "-af", "apad")
		} else if hasAudio(ctx, ffprobe, video, inputFormat) {
			args = append(args, "-map", "0:v:0", "-map", "0:a:0", "-af", "apad")
		} else {
			args = append(args, "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-map", "0:v:0", "-map", "1:a:0")
		}
		filename := fmt.Sprintf("clip-%02d.mp4", i)
		args = append(args, "-t", strconv.FormatFloat(duration, 'f', 3, 64), "-vf", filter, "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-threads", "2", "-b:v", "1800k")
		if options.Sound != "mute" {
			args = append(args, "-c:a", "aac", "-ac", "2", "-ar", "48000")
		}
		args = append(args, filename)
		if err := runFFmpeg(ctx, ffmpeg, dir, args...); err != nil {
			fail(c, 502, "Could not compose video")
			return
		}
		fmt.Fprintf(&list, "file '%s'\n", filename)
		if caption := strings.Join(strings.Fields(item.caption), " "); caption != "" && options.Subtitles != "none" {
			fmt.Fprintf(&subtitles, "%d\n%s --> %s\n%s\n\n", i+1, subtitleTime(elapsed), subtitleTime(elapsed+duration), caption)
		}
		elapsed += duration
	}
	if os.WriteFile(filepath.Join(dir, "list.txt"), []byte(list.String()), 0600) != nil {
		fail(c, 500, "Could not save work")
		return
	}
	args := []string{"-protocol_whitelist", "file", "-f", "concat", "-safe", "1", "-i", "list.txt"}
	videoArgs := []string{"-c:v", "copy"}
	if subtitles.Len() > 0 {
		if os.WriteFile(filepath.Join(dir, "captions.srt"), []byte(subtitles.String()), 0600) != nil {
			fail(c, 500, "Could not save work")
			return
		}
		burn := false
		if options.Subtitles == "burn" {
			filters, _ := exec.CommandContext(ctx, ffmpeg, "-hide_banner", "-filters").Output()
			burn = slices.Contains(strings.Fields(string(filters)), "subtitles")
		}
		if burn {
			videoArgs = []string{"-vf", "subtitles=captions.srt", "-c:v", "libx264", "-preset", "veryfast", "-threads", "2", "-crf", "21"}
		} else {
			args = append(args, "-f", "srt", "-i", "captions.srt", "-map", "0:v", "-map", "0:a?", "-map", "1:s", "-c:s", "mov_text", "-disposition:s:0", "default")
		}
	}
	args = append(args, videoArgs...)
	// AAC encoder padding overlaps at segment boundaries. Re-encode the
	// joined audio so the final MP4 has monotonic audio timestamps.
	if options.Sound != "mute" {
		args = append(args, "-c:a", "aac", "-af", "aresample=async=1:first_pts=0")
	}
	args = append(args, "-movflags", "+faststart", "result.mp4")
	if err := runFFmpeg(ctx, ffmpeg, dir, args...); err != nil {
		fail(c, 502, "Could not compose video")
		return
	}
	file, err := os.Open(filepath.Join(dir, "result.mp4"))
	if err != nil {
		fail(c, 500, "Could not save work")
		return
	}
	defer file.Close()
	run := Run{ID: uuid.NewString(), UserID: c.GetInt("id"), Kind: "video", Status: "completed", Source: "comic", Prompt: in.Name}
	blob, err := saveBlob(ctx, run.UserID, run.ID, file, maxVideoBytes, "video")
	if err != nil {
		fail(c, 500, "Could not save work")
		return
	}
	if err := model.DB.WithContext(ctx).Create(&run).Error; err != nil {
		_ = model.DB.Delete(&blob).Error
		removeBlob(blob)
		fail(c, 500, "Could not save work")
		return
	}
	run.Media = []Blob{blob}
	common.ApiSuccess(c, run)
}

func mediaFormat(mime string) string {
	switch mime {
	case "video/mp4":
		return "mov"
	case "video/webm":
		return "matroska"
	case "audio/mpeg":
		return "mp3"
	case "audio/ogg":
		return "ogg"
	case "audio/wave":
		return "wav"
	default:
		return "unknown"
	}
}

func mediaDuration(ctx context.Context, probe, filename, mime string) (float64, error) {
	out, err := exec.CommandContext(ctx, probe, "-v", "error", "-protocol_whitelist", "file", "-f", mediaFormat(mime), "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", filename).Output()
	if err != nil {
		return 0, err
	}
	seconds, err := strconv.ParseFloat(strings.TrimSpace(string(out)), 64)
	if err != nil || seconds <= 0 || math.IsNaN(seconds) || math.IsInf(seconds, 0) {
		return 0, errors.New("invalid duration")
	}
	return seconds, nil
}

func hasAudio(ctx context.Context, probe, filename, format string) bool {
	out, err := exec.CommandContext(ctx, probe, "-v", "error", "-protocol_whitelist", "file", "-f", format, "-select_streams", "a:0", "-show_entries", "stream=index", "-of", "csv=p=0", filename).Output()
	return err == nil && len(out) != 0
}

func runFFmpeg(ctx context.Context, binary, dir string, args ...string) error {
	command := exec.CommandContext(ctx, binary, append([]string{"-nostdin", "-v", "error", "-xerror", "-filter_threads", "2", "-max_alloc", "134217728"}, args...)...)
	command.Dir = dir
	command.Stderr = io.Discard
	return command.Run()
}

func subtitleTime(seconds float64) string {
	ms := int64(math.Round(seconds * 1000))
	return fmt.Sprintf("%02d:%02d:%02d,%03d", ms/3600000, ms/60000%60, ms/1000%60, ms%1000)
}
