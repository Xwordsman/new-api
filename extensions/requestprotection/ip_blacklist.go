package requestprotection

import (
	"errors"
	"net/http"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/requestprotection/policy"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

// EnforceIPBlacklist runs before authentication, including on web and unmatched
// routes. Only retain the route template, never raw paths, query strings or bodies.
func EnforceIPBlacklist(c *gin.Context) {
	if !policy.SiteIPBlacklist.Blocked(c.ClientIP(), c.FullPath(), time.Now().Unix()) {
		c.Next()
		return
	}
	c.Header("Cache-Control", "private, no-store")
	c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": gin.H{
		"message": i18n.T(c, i18n.MsgRequestProtectionBlocked),
		"type":    "permission_error",
		"code":    "ip_blocked",
	}})
}

func getIPBlacklist(c *gin.Context) {
	if err := policy.SiteIPBlacklist.Refresh(model.DB.WithContext(c.Request.Context())); err != nil {
		respond(c, nil, err)
		return
	}
	respond(c, policy.SiteIPBlacklist.View(time.Now().Unix()), nil)
}

func putIPBlacklist(c *gin.Context) {
	var change policy.IPBlacklistChange
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16*1024)
	if common.DecodeJsonBody(c.Request.Body, &change) != nil {
		respond(c, nil, policy.ErrInvalid)
		return
	}
	err := policy.SiteIPBlacklist.Change(model.DB.WithContext(c.Request.Context()), change, c.GetInt("id"), c.ClientIP(), time.Now().Unix())
	if err != nil {
		if msg, ok := errors.AsType[*common.Message](err); ok {
			common.ApiError(c, msg)
			return
		}
		respond(c, nil, err)
		return
	}
	model.BumpSyncTopic(model.SyncTopicOptions)
	respond(c, policy.SiteIPBlacklist.View(time.Now().Unix()), nil)
}
