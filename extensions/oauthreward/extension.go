package oauthreward

import (
	"errors"
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/oauthreward/policy"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/oauth"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type Provider struct {
	policy.Setting
	Name            string `json:"name"`
	Slug            string `json:"slug"`
	Custom          bool   `json:"custom"`
	LoginEnabled    bool   `json:"login_enabled"`
	SignupSupported bool   `json:"signup_supported"`
}

func Migrate(db *gorm.DB) error { return policy.Migrate(db) }

// ProviderKey uses immutable custom IDs rather than editable slugs. Built-in
// identity columns are likewise independent of their display names.
func ProviderKey(provider oauth.Provider) string {
	if custom, ok := provider.(*oauth.GenericOAuthProvider); ok {
		return "custom:" + strconv.Itoa(custom.GetProviderId())
	}
	return "builtin:" + provider.ProviderUserIDColumn()
}

func SignupContext(tx *gorm.DB, provider oauth.Provider, subject string) (*gorm.DB, error) {
	return policy.WithSignup(tx, ProviderKey(provider), provider.GetName(), subject)
}

func Catalog(db *gorm.DB) ([]Provider, error) {
	providers := make([]Provider, 0)
	for slug, provider := range oauth.GetAllProviders() {
		if _, custom := provider.(*oauth.GenericOAuthProvider); custom {
			continue
		}
		providers = append(providers, Provider{Setting: policy.Setting{ProviderKey: ProviderKey(provider), AmountUSD: "0"}, Name: provider.GetName(), Slug: slug,
			LoginEnabled: provider.IsEnabled(), SignupSupported: provider.ProviderUserIDColumn() != "telegram_id"})
	}
	providers = append(providers, Provider{Setting: policy.Setting{ProviderKey: "builtin:wechat_id", AmountUSD: "0"}, Name: "WeChat", Slug: "wechat", LoginEnabled: common.WeChatAuthEnabled, SignupSupported: true})
	var custom []struct {
		Id         int
		Name, Slug string
		Enabled    bool
	}
	if err := db.Table("custom_oauth_providers").Select("id, name, slug, enabled").Order("id ASC").Find(&custom).Error; err != nil {
		return nil, err
	}
	for _, config := range custom {
		registered, ok := oauth.GetProvider(config.Slug).(*oauth.GenericOAuthProvider)
		available := ok && registered.GetProviderId() == config.Id && config.Enabled && registered.IsEnabled()
		providers = append(providers, Provider{Setting: policy.Setting{ProviderKey: "custom:" + strconv.Itoa(config.Id), AmountUSD: "0"}, Name: config.Name,
			Slug: config.Slug, Custom: true, LoginEnabled: available, SignupSupported: true})
	}
	var settings []policy.Setting
	if err := db.Find(&settings).Error; err != nil {
		return nil, err
	}
	byKey := make(map[string]policy.Setting, len(settings))
	for _, s := range settings {
		byKey[s.ProviderKey] = s
	}
	for i := range providers {
		if s, ok := byKey[providers[i].ProviderKey]; ok {
			providers[i].Setting = s
		}
	}
	slices.SortFunc(providers, func(a, b Provider) int {
		if a.Custom != b.Custom {
			if a.Custom {
				return -1
			}
			return 1
		}
		if a.ProviderKey < b.ProviderKey {
			return -1
		}
		if a.ProviderKey > b.ProviderKey {
			return 1
		}
		return 0
	})
	return providers, nil
}

// PublicSignupRewards exposes only active signup offers, never administrative
// metadata, OAuth credentials, or individual reward records.
func PublicSignupRewards(db *gorm.DB, registrationEnabled bool) (map[string]string, error) {
	rewards := make(map[string]string)
	if db == nil || !registrationEnabled {
		return rewards, nil
	}
	providers, err := Catalog(db)
	if err != nil {
		return nil, err
	}
	for _, provider := range providers {
		amount, err := strconv.ParseFloat(provider.AmountUSD, 64)
		if provider.Enabled && provider.LoginEnabled && provider.SignupSupported && err == nil && amount > 0 && amount <= 10000 {
			rewards[provider.ProviderKey] = provider.AmountUSD
		}
	}
	return rewards, nil
}

func RegisterRoutes(api *gin.RouterGroup) {
	admin := api.Group("/extensions/oauth-rewards/admin", middleware.RootAuth(), middleware.DisableCache())
	admin.GET("/providers", getProviders)
	admin.GET("/records", getRecords)
	writes := admin.Group("", middleware.StrictSessionCookieOriginGuard(), middleware.UserCriticalRateLimit("oauth-rewards-admin"))
	writes.PUT("/settings", putSettings)
	writes.POST("/review", review)
}

func respond(c *gin.Context, data any, err error) {
	if err == nil {
		common.ApiSuccess(c, data)
		return
	}
	if errors.Is(err, policy.ErrInvalid) || errors.Is(err, policy.ErrConflict) || errors.Is(err, policy.ErrWallet) {
		common.ApiError(c, err)
		return
	}
	common.SysError("third-party signup reward: " + err.Error())
	common.ApiErrorT(c, "Third-party signup rewards are temporarily unavailable")
}

func getProviders(c *gin.Context) {
	providers, err := Catalog(model.DB.WithContext(c.Request.Context()))
	respond(c, providers, err)
}

func putSettings(c *gin.Context) {
	var input policy.Setting
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	if common.DecodeJson(c.Request.Body, &input) != nil {
		respond(c, nil, policy.ErrInvalid)
		return
	}
	db := model.DB.WithContext(c.Request.Context())
	providers, err := Catalog(db)
	if err != nil {
		respond(c, nil, err)
		return
	}
	index := slices.IndexFunc(providers, func(p Provider) bool { return p.ProviderKey == input.ProviderKey })
	if index < 0 || !providers[index].SignupSupported {
		respond(c, nil, policy.ErrInvalid)
		return
	}
	s, err := policy.SaveSetting(db, c.GetInt("id"), input, time.Now())
	respond(c, s, err)
}

type Record struct {
	policy.Reward
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
}

func getRecords(c *gin.Context) {
	page, _ := strconv.Atoi(c.Query("page"))
	page = max(1, min(page, 100000))
	q := model.DB.WithContext(c.Request.Context()).Model(&policy.Reward{})
	if state := c.Query("state"); state != "" {
		if !slices.Contains([]string{"pending", "credited", "rejected"}, state) {
			respond(c, nil, policy.ErrInvalid)
			return
		}
		q = q.Where("state = ?", state)
	}
	if key := c.Query("provider_key"); key != "" {
		if len(key) > 100 {
			respond(c, nil, policy.ErrInvalid)
			return
		}
		q = q.Where("provider_key = ?", key)
	}
	if rawID := c.Query("user_id"); rawID != "" {
		id, err := strconv.Atoi(rawID)
		if err != nil || id <= 0 {
			respond(c, nil, policy.ErrInvalid)
			return
		}
		q = q.Where("user_id = ?", id)
	}
	var total int64
	if err := q.Count(&total).Error; err != nil {
		respond(c, nil, err)
		return
	}
	rewards := make([]policy.Reward, 0)
	if err := q.Order("user_id DESC").Limit(20).Offset((page - 1) * 20).Find(&rewards).Error; err != nil {
		respond(c, nil, err)
		return
	}
	ids := make([]int, len(rewards))
	for i, r := range rewards {
		ids[i] = r.UserID
	}
	var users []struct {
		Id                    int
		Username, DisplayName string
	}
	if len(ids) > 0 {
		if err := model.DB.WithContext(c.Request.Context()).Table("users").Select("id, username, display_name").Where("id IN ?", ids).Find(&users).Error; err != nil {
			respond(c, nil, err)
			return
		}
	}
	byID := make(map[int]Record, len(users))
	for _, u := range users {
		byID[u.Id] = Record{Username: u.Username, DisplayName: u.DisplayName}
	}
	items := make([]Record, len(rewards))
	for i, r := range rewards {
		items[i] = byID[r.UserID]
		items[i].Reward = r
	}
	respond(c, gin.H{"items": items, "total": total, "page": page}, nil)
}

func review(c *gin.Context) {
	var input struct {
		UserID  int    `json:"user_id"`
		Approve *bool  `json:"approve"`
		Reason  string `json:"reason"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	if common.DecodeJson(c.Request.Body, &input) != nil || input.Approve == nil {
		respond(c, nil, policy.ErrInvalid)
		return
	}
	quota, err := policy.Review(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), input.UserID, *input.Approve, input.Reason, time.Now())
	if err == nil && quota > 0 {
		model.SyncSignupRewardWalletCache(input.UserID, quota)
	}
	respond(c, nil, err)
}
