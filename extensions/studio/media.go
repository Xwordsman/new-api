package studio

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

const maxImageBytes = 12 << 20
const maxReferenceBytes = 4 << 20
const maxVideoBytes = 96 << 20

var studioImageClient = service.NewPublicHTTPSFetchClient()

func referenceDataURL(c *gin.Context, id string) (string, error) {
	blob, err := ownedBlob(c, id)
	if err != nil || blob.Size > maxReferenceBytes || (blob.Mime != "image/png" && blob.Mime != "image/jpeg" && blob.Mime != "image/webp") {
		return "", errors.New("invalid reference")
	}
	image, err := os.ReadFile(blobPath(blob))
	if err != nil || int64(len(image)) != blob.Size {
		return "", errors.New("invalid reference")
	}
	return "data:" + blob.Mime + ";base64," + base64.StdEncoding.EncodeToString(image), nil
}

func mediaDirectory() string {
	if dir := os.Getenv("STUDIO_MEDIA_DIR"); dir != "" {
		return dir
	}
	return "studio-media"
}

func blobPath(blob Blob) string { return filepath.Join(mediaDirectory(), blob.ID) }
func removeBlob(blob Blob)      { _ = os.Remove(blobPath(blob)) }

var errInvalidMedia = errors.New("unsupported studio media")
var errStudioStorageFull = errors.New("studio storage is full")

func saveBlob(ctx context.Context, owner int, runID string, input io.Reader, limit int64, allowed string) (Blob, error) {
	var blob Blob
	if err := os.MkdirAll(mediaDirectory(), 0700); err != nil {
		return blob, err
	}
	reader := io.LimitReader(input, limit+1)
	signature := make([]byte, 512)
	n, err := io.ReadFull(reader, signature)
	if errors.Is(err, io.EOF) {
		return blob, errInvalidMedia
	}
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) {
		return blob, err
	}
	signature = signature[:n]
	mime := http.DetectContentType(signature)
	switch mime {
	case "image/png", "image/jpeg", "image/webp", "image/gif", "video/mp4", "video/webm", "audio/mpeg", "audio/wave", "audio/ogg":
	default:
		return blob, errInvalidMedia
	}
	if (allowed == "reference" && mime != "image/png" && mime != "image/jpeg" && mime != "image/webp") ||
		(allowed != "reference" && !strings.HasPrefix(mime, allowed+"/")) {
		return blob, errInvalidMedia
	}
	blob = Blob{ID: uuid.NewString(), UserID: owner, RunID: runID, Mime: mime}
	file, err := os.OpenFile(blobPath(blob), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return Blob{}, err
	}
	blob.Size, err = io.Copy(file, io.MultiReader(bytes.NewReader(signature), reader))
	closeErr := file.Close()
	if err = errors.Join(err, closeErr); err != nil {
		removeBlob(blob)
		return Blob{}, err
	}
	if blob.Size > limit {
		removeBlob(blob)
		return Blob{}, errInvalidMedia
	}
	err = model.DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockOwner(tx, owner); err != nil {
			return err
		}
		var storedBytes int64
		if err := tx.Model(&Blob{}).Where("user_id = ?", owner).Select("COALESCE(SUM(size), 0)").Scan(&storedBytes).Error; err != nil {
			return err
		}
		if blob.Size > (1<<30)-storedBytes {
			return errStudioStorageFull
		}
		return tx.Create(&blob).Error
	})
	if err != nil {
		removeBlob(blob)
		return Blob{}, err
	}
	return blob, nil
}

func ownedBlob(c *gin.Context, id string) (Blob, error) {
	var blob Blob
	if _, err := uuid.Parse(id); err != nil {
		return blob, err
	}
	err := model.DB.Where("id = ? AND user_id = ?", id, c.GetInt("id")).First(&blob).Error
	return blob, err
}

func upload(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxReferenceBytes)
	blob, err := saveBlob(c.Request.Context(), c.GetInt("id"), "", c.Request.Body, maxReferenceBytes, "reference")
	if err != nil {
		fail(c, 400, "Could not save image")
		return
	}
	common.ApiSuccess(c, blob)
}

func deleteUpload(c *gin.Context) {
	blob, err := ownedBlob(c, c.Param("id"))
	if err != nil || blob.RunID != "" {
		fail(c, 404, "Media not found")
		return
	}
	if model.DB.Delete(&blob).Error != nil {
		fail(c, 500, "Could not delete media")
		return
	}
	removeBlob(blob)
	common.ApiSuccess(c, nil)
}

func serveMedia(c *gin.Context) {
	blob, err := ownedBlob(c, c.Param("id"))
	if err != nil {
		fail(c, 404, "Media not found")
		return
	}
	file, err := os.Open(blobPath(blob))
	if err != nil {
		fail(c, 404, "Media not found")
		return
	}
	defer file.Close()
	c.Header("Content-Type", blob.Mime)
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Content-Security-Policy", "sandbox; default-src 'none'")
	c.Header("Cross-Origin-Resource-Policy", "same-origin")
	http.ServeContent(c.Writer, c.Request, blob.ID, time.Unix(blob.CreatedAt, 0), file)
}

func publicPreviewURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.Host != "" && u.User == nil && len(raw) <= 4096
}

func archiveImage(ctx context.Context, run Run, encoded, rawURL string) (Blob, error) {
	if encoded == "" && strings.HasPrefix(rawURL, "data:image/") {
		if header, content, ok := strings.Cut(rawURL, ","); ok && strings.HasSuffix(header, ";base64") {
			encoded = content
		}
	}
	if encoded != "" {
		return saveBlob(ctx, run.UserID, run.ID, base64.NewDecoder(base64.StdEncoding, strings.NewReader(encoded)), maxImageBytes, "image")
	}
	if !publicPreviewURL(rawURL) || service.ValidateSSRFProtectedFetchURL(rawURL) != nil {
		return Blob{}, errors.New("invalid image URL")
	}
	ctx, cancel := context.WithTimeout(ctx, 35*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return Blob{}, err
	}
	response, err := studioImageClient.Do(request)
	if err != nil {
		return Blob{}, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return Blob{}, errors.New("image download failed")
	}
	return saveBlob(ctx, run.UserID, run.ID, response.Body, maxImageBytes, "image")
}
