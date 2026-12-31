package events

import (
	"errors"
	"io"
	"maps"
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/redemptionshop"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/groupdiscount"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func RegisterRoutes(api *gin.RouterGroup) {
	routes := api.Group("/extensions/events", middleware.DisableCache())
	routes.GET("/navigation", navigation)
	routes.GET("/page", middleware.TryUserAuth(), page)
	routes.GET("/buy/:slug/:amount", buy)
	users := routes.Group("/new-year", middleware.UserAuth())
	users.GET("/progress", newYearProgress)
	users.POST("/open/:slot", middleware.StrictSessionCookieOriginGuard(), middleware.UserCriticalRateLimit("new-year-open"), openNewYearPacket)
	admin := routes.Group("/admin", middleware.RootAuth())
	admin.GET("/settings", settings)
	admin.PUT("/settings", middleware.StrictSessionCookieOriginGuard(), middleware.UserCriticalRateLimit("event-settings"), settings)
}

type groupOffer struct {
	Name   string                        `json:"name"`
	Label  string                        `json:"label"`
	Ratio  *float64                      `json:"ratio,omitempty"`
	Factor float64                       `json:"factor"`
	Until  int64                         `json:"until"`
	Next   *groupdiscount.ScheduledOffer `json:"next,omitempty"`
}

func groupOffers(names []string, userGroup string, userID int, admin bool, now time.Time) []groupOffer {
	result := []groupOffer{}
	if len(names) == 0 {
		return result
	}
	usable := service.GetUserUsableGroups(userGroup)
	ratios := ratio_setting.GetGroupRatioCopy()
	offers, limits := groupdiscount.Default.OffersForUser(userID, now)
	for _, name := range names {
		if _, ok := usable[name]; !ok && !admin {
			continue
		}
		ratio, ok := ratios[name]
		if !ok {
			continue
		}
		offer := offers[name]
		item := groupOffer{Name: name, Label: offer.Label, Factor: 1}
		if userGroup != "" {
			if custom, ok := ratio_setting.GetGroupGroupRatio(userGroup, name); ok {
				ratio = custom
			}
		}
		if admin || userGroup != "" {
			item.Ratio = &ratio
		}
		if offer.Active {
			item.Factor, item.Until = offer.Factor, offer.EndsAt
		}
		if limit, matched := limits[name]; matched && limit < ratio*item.Factor {
			item.Ratio, item.Factor = &limit, 1
		}
		if schedule := offer.Schedule; schedule != nil {
			item.Next = schedule.NextOffer
			if item.Next == nil && offer.NextStart > 0 {
				item.Next = &groupdiscount.ScheduledOffer{StartsAt: offer.NextStart, EndsAt: offer.EndsAt, Factor: schedule.NextFactor}
			}
		}
		result = append(result, item)
	}
	return result
}

func settings(c *gin.Context) {
	db := model.DB.WithContext(c.Request.Context())
	var s Settings
	var err error
	if c.Request.Method == http.MethodPut {
		body, readErr := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, maxSettingsSize))
		if readErr != nil || common.Unmarshal(body, &s) != nil {
			common.ApiError(c, errInvalid)
			return
		}
		s, err = saveSettings(db, s)
	} else {
		s, _, err = readSettings(db)
	}
	if err != nil {
		var message *common.Message
		if errors.As(err, &message) {
			common.ApiError(c, message)
		} else {
			common.ApiErrorT(c, "Event center is unavailable")
		}
		return
	}
	now := time.Now()
	names := setting.OrderGroupNames(slices.Collect(maps.Keys(ratio_setting.GetGroupRatioCopy())))
	stores, storeErr := redemptionshop.PublicStores(db, operation_setting.IsPaymentComplianceConfirmed())
	common.ApiSuccess(c, gin.H{
		"settings":       s,
		"new_year_event": newYearEvent(),
		"groups":         groupOffers(names, "", 0, true, now),
		"store_enabled":  storeErr == nil && len(stores) > 0,
		"now":            now.Unix(),
	})
}

func navigation(c *gin.Context) {
	s, _, err := readSettings(model.DB.WithContext(c.Request.Context()))
	if err != nil {
		common.ApiErrorT(c, "Event center is unavailable")
		return
	}
	now := time.Now().Unix()
	var link gin.H
	if e := s.published("", now); e != nil && e.NavLabel != "" {
		link = gin.H{"slug": e.Slug, "nav_label": e.NavLabel, "icon": e.Icon, "color": e.Color, "ends_at": e.EndsAt}
	}
	common.ApiSuccess(c, gin.H{"link": link, "now": now})
}

func storeURL(db *gorm.DB, e *Event, now int64) string {
	if e == nil || e.StartsAt > now || e.EndsAt <= now {
		return ""
	}
	stores, err := redemptionshop.PublicStores(db, operation_setting.IsPaymentComplianceConfirmed())
	if err != nil || len(stores) == 0 {
		return ""
	}
	return stores[0].URL
}

func page(c *gin.Context) {
	db := model.DB.WithContext(c.Request.Context())
	s, _, err := readSettings(db)
	if err != nil {
		common.ApiErrorT(c, "Event center is unavailable")
		return
	}
	now := time.Now()
	e := s.published(c.Query("slug"), now.Unix())
	if e == nil {
		common.ApiSuccess(c, nil)
		return
	}
	groups := []groupOffer{}
	if e.EndsAt > now.Unix() {
		groups = groupOffers(e.Groups, c.GetString("user_group"), c.GetInt("id"), false, now)
	}
	// Only the purchase endpoint resolves the external destination.
	e.Groups = []string{}
	for i := range e.Tiers {
		e.Tiers[i].URL = ""
	}
	common.ApiSuccess(c, gin.H{"event": e, "groups": groups, "revision": s.Revision, "now": now.Unix(), "store_enabled": storeURL(db, e, now.Unix()) != ""})
}

func buy(c *gin.Context) {
	db := model.DB.WithContext(c.Request.Context())
	s, _, err := readSettings(db)
	if err != nil {
		common.ApiErrorT(c, "Event center is unavailable")
		return
	}
	now := time.Now().Unix()
	e := s.published(c.Param("slug"), now)
	if e == nil {
		c.Redirect(http.StatusFound, "/events")
		return
	}
	fallback := storeURL(db, e, now)
	if fallback != "" && strconv.FormatInt(s.Revision, 10) == c.Query("revision") {
		for _, tier := range e.Tiers {
			if strconv.Itoa(tier.Amount) == c.Param("amount") {
				if tier.URL != "" {
					fallback = tier.URL
				}
				c.Redirect(http.StatusFound, fallback)
				return
			}
		}
	}
	c.Redirect(http.StatusFound, "/events/"+e.Slug)
}
