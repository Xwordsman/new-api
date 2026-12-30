package controller

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/extensions"
	"github.com/QuantumNous/new-api/extensions/newyeartheme"
	"github.com/QuantumNous/new-api/extensions/oauthreward"
	"github.com/QuantumNous/new-api/extensions/registrationrisk"
	"github.com/QuantumNous/new-api/extensions/registrationrisk/guard"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/oauth"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/system_setting"

	"github.com/gin-gonic/gin"
	"golang.org/x/sync/semaphore"
)

func TestStatus(c *gin.Context) {
	err := model.PingDB()
	if err != nil {
		writeAccountStatusError(c, http.StatusServiceUnavailable, "Database connection failed")
		return
	}
	// 获取HTTP统计信息
	httpStats := middleware.GetStats()
	c.JSON(http.StatusOK, gin.H{
		"success":    true,
		"message":    "Server is running",
		"http_stats": httpStats,
	})
	return
}

func GetStatus(c *gin.Context) {
	invitationRegistrationEnabled := false
	// Public site configuration must remain available during a protection-storage
	// outage. Registration endpoints still require a successful server-side check.
	riskSettings := guard.Defaults()
	if model.DB != nil {
		var err error
		invitationRegistrationEnabled, err = extensions.InvitationRegistrationEnabled(model.DB)
		if err != nil {
			common.SysError("failed to load invitation registration status: " + err.Error())
		}
		loaded, riskErr := guard.GetSettings(model.DB.WithContext(c.Request.Context()))
		if riskErr != nil {
			common.SysError("failed to load registration protection status: " + riskErr.Error())
		} else {
			riskSettings = loaded
			if _, err := registrationrisk.Device(c); err != nil {
				common.SysError("failed to initialize registration browser signal: " + err.Error())
			}
		}
	}
	extensionDB := model.DB
	if extensionDB != nil {
		extensionDB = extensionDB.WithContext(c.Request.Context())
	}
	extensionFeatures, err := extensions.FeatureStatus(extensionDB)
	if err != nil {
		common.SysError("failed to load extension feature status: " + err.Error())
	}
	common.OptionMapRWMutex.RLock()
	registrationEnabled := common.RegisterEnabled
	common.OptionMapRWMutex.RUnlock()
	signupRewards, err := oauthreward.PublicSignupRewards(extensionDB, registrationEnabled)
	if err != nil {
		common.SysError("failed to load public OAuth signup rewards: " + err.Error())
	}
	cs := console_setting.GetConsoleSetting()
	passkeySetting := system_setting.PasskeySettingsSnapshot()
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()

	legalSetting := system_setting.GetLegalSettings()

	data := gin.H{
		"version":                         common.Version,
		"start_time":                      common.StartTime,
		"email_verification":              common.EmailVerificationEnabled,
		"registration_email_verification": common.EmailVerificationEnabled || riskSettings.RequireEmail,
		"registration_turnstile_check":    common.TurnstileCheckEnabled || riskSettings.Mode == "enforce" && riskSettings.Captcha,
		"github_oauth":                    common.GitHubOAuthEnabled,
		"github_client_id":                common.GitHubClientId,
		"discord_oauth":                   system_setting.GetDiscordSettings().Enabled,
		"discord_client_id":               system_setting.GetDiscordSettings().ClientId,
		"linuxdo_oauth":                   common.LinuxDOOAuthEnabled,
		"linuxdo_client_id":               common.LinuxDOClientId,
		"linuxdo_minimum_trust_level":     common.LinuxDOMinimumTrustLevel,
		"telegram_oauth":                  common.TelegramOAuthEnabled,
		"telegram_oauth_configured":       oauth.TelegramConfigurationError() == nil,
		"telegram_bot_name":               common.TelegramBotName,
		"theme":                           "default",
		"new_year_theme":                  newyeartheme.Parse(common.OptionMap[newyeartheme.OptionKey]),
		"system_name":                     common.SystemName,
		"logo":                            common.Logo,
		"footer_html":                     common.Footer,
		"wechat_qrcode":                   common.WeChatAccountQRCodeImageURL,
		"wechat_login":                    common.WeChatAuthEnabled,
		"server_address":                  system_setting.ServerAddress,
		"turnstile_check":                 common.TurnstileCheckEnabled,
		"turnstile_site_key":              common.TurnstileSiteKey,
		"docs_link":                       operation_setting.GetGeneralSetting().DocsLink,
		"quota_per_unit":                  common.QuotaPerUnit,
		// 兼容旧前端：保留 display_in_currency，同时提供新的 quota_display_type
		"display_in_currency":             operation_setting.IsCurrencyDisplay(),
		"quota_display_type":              operation_setting.GetQuotaDisplayType(),
		"custom_currency_symbol":          operation_setting.GetGeneralSetting().CustomCurrencySymbol,
		"custom_currency_exchange_rate":   operation_setting.GetGeneralSetting().CustomCurrencyExchangeRate,
		"enable_batch_update":             common.BatchUpdateEnabled,
		"enable_drawing":                  common.DrawingEnabled,
		"enable_task":                     common.TaskEnabled,
		"enable_data_export":              common.DataExportEnabled,
		"data_export_default_time":        common.DataExportDefaultTime,
		"default_collapse_sidebar":        common.DefaultCollapseSidebar,
		"mj_notify_enabled":               setting.MjNotifyEnabled,
		"chats":                           setting.Chats,
		"demo_site_enabled":               operation_setting.DemoSiteEnabled,
		"self_use_mode_enabled":           operation_setting.SelfUseModeEnabled,
		"register_enabled":                common.RegisterEnabled,
		"password_login_enabled":          common.PasswordLoginEnabled,
		"password_register_enabled":       common.PasswordRegisterEnabled,
		"invitation_registration_enabled": invitationRegistrationEnabled,
		"default_use_auto_group":          setting.DefaultUseAutoGroup,

		"password_login_encryption_enabled": common.PasswordLoginEncryptionEnabled,

		"usd_exchange_rate": operation_setting.USDExchangeRate,
		"price":             operation_setting.Price,
		"stripe_unit_price": setting.StripeUnitPrice,

		// 面板启用开关
		"api_info_enabled":      cs.ApiInfoEnabled,
		"uptime_kuma_enabled":   cs.UptimeKumaEnabled,
		"announcements_enabled": cs.AnnouncementsEnabled,
		"faq_enabled":           cs.FAQEnabled,

		// 模块管理配置
		"HeaderNavModules":    common.OptionMap["HeaderNavModules"],
		"SidebarModulesAdmin": common.OptionMap["SidebarModulesAdmin"],
		"extension_features":  extensionFeatures,

		"oidc_enabled":                system_setting.GetOIDCSettings().Enabled,
		"oidc_client_id":              system_setting.GetOIDCSettings().ClientId,
		"oidc_authorization_endpoint": system_setting.GetOIDCSettings().AuthorizationEndpoint,
		"oidc_display_name":           system_setting.GetOIDCSettings().GetEffectiveDisplayName(),
		"passkey_login":               passkeySetting.Enabled,
		"passkey_display_name":        passkeySetting.RPDisplayName,
		"passkey_rp_id":               passkeySetting.EffectiveRPID(),
		"passkey_rp_ids":              passkeySetting.RelyingPartyIDs(),
		"passkey_allow_insecure":      passkeySetting.AllowInsecureOrigin,
		"passkey_user_verification":   passkeySetting.UserVerification,
		"passkey_attachment":          passkeySetting.AttachmentPreference,
		"setup":                       constant.Setup,
		"user_agreement_enabled":      legalSetting.UserAgreement != "",
		"privacy_policy_enabled":      legalSetting.PrivacyPolicy != "",
		"checkin_enabled":             extensionFeatures["checkin"],
		"log_export_enabled":          operation_setting.GetLogSetting().UserExportEnabled,
		"log_max_range_days":          operation_setting.GetLogSetting().MaxRangeDays,
		"quota_remind_enabled":        common.QuotaRemindEnabled,
		"quota_remind_threshold":      common.QuotaRemindThreshold,
	}
	if common.RegisterEnabled && len(signupRewards) > 0 {
		data["oauth_signup_rewards"] = signupRewards
	}

	// 根据启用状态注入可选内容
	if cs.ApiInfoEnabled {
		data["api_info"] = console_setting.GetApiInfo()
	}
	if cs.AnnouncementsEnabled {
		data["announcements"] = console_setting.GetAnnouncements()
	}
	if cs.FAQEnabled {
		data["faq"] = console_setting.GetFAQ()
	}

	// Add enabled custom OAuth providers
	customProviders := oauth.GetEnabledCustomProviders()
	if len(customProviders) > 0 {
		type CustomOAuthInfo struct {
			Id                    int    `json:"id"`
			Name                  string `json:"name"`
			Slug                  string `json:"slug"`
			Icon                  string `json:"icon"`
			ClientId              string `json:"client_id"`
			AuthorizationEndpoint string `json:"authorization_endpoint"`
			Scopes                string `json:"scopes"`
		}
		providersInfo := make([]CustomOAuthInfo, 0, len(customProviders))
		for _, p := range customProviders {
			config := p.GetConfig()
			providersInfo = append(providersInfo, CustomOAuthInfo{
				Id:                    config.Id,
				Name:                  config.Name,
				Slug:                  config.Slug,
				Icon:                  config.Icon,
				ClientId:              config.ClientId,
				AuthorizationEndpoint: config.AuthorizationEndpoint,
				Scopes:                config.Scopes,
			})
		}
		data["custom_oauth_providers"] = providersInfo
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    data,
	})
	return
}

func GetNotice(c *gin.Context) {
	common.OptionMapRWMutex.RLock()
	notice := common.OptionMap["Notice"]
	common.OptionMapRWMutex.RUnlock()
	serveRevalidatedJSON(c, notice)
}

func GetAbout(c *gin.Context) {
	common.OptionMapRWMutex.RLock()
	about := common.OptionMap["About"]
	common.OptionMapRWMutex.RUnlock()
	serveRevalidatedJSON(c, about)
}

func GetUserAgreement(c *gin.Context) {
	serveRevalidatedJSON(c, system_setting.GetLegalSettings().UserAgreement)
}

func GetPrivacyPolicy(c *gin.Context) {
	serveRevalidatedJSON(c, system_setting.GetLegalSettings().PrivacyPolicy)
}

func GetMidjourney(c *gin.Context) {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    common.OptionMap["Midjourney"],
	})
	return
}

func GetHomePageContent(c *gin.Context) {
	common.OptionMapRWMutex.RLock()
	homePageContent := common.OptionMap["HomePageContent"]
	common.OptionMapRWMutex.RUnlock()
	serveRevalidatedJSON(c, homePageContent)
}

// Limit anonymous email work independently of the per-IP request limits.
const maxAccountEmails = 32

var accountEmailSlots = semaphore.NewWeighted(maxAccountEmails)

// WaitForAccountEmails drains accepted work after HTTP shutdown, before the DB closes.
func WaitForAccountEmails(ctx context.Context) error {
	if err := accountEmailSlots.Acquire(ctx, maxAccountEmails); err != nil {
		return err
	}
	accountEmailSlots.Release(maxAccountEmails)
	return nil
}

// Keep both the account lookup and provider latency out of the HTTP response.
// Never pass a pooled Gin context or the original request to the worker.
func dispatchAccountEmail(c *gin.Context, email string, retryAfter int, deliver func(email, lang, requestID string)) {
	lang, requestID := i18n.StatedLang(c), c.GetString(common.RequestIdKey)
	if !accountEmailSlots.TryAcquire(1) {
		common.ApiErrorStatus(c, http.StatusServiceUnavailable, common.NewMessage("Please try again later."))
		return
	}
	go func() {
		defer accountEmailSlots.Release(1)
		defer func() {
			if recover() != nil {
				common.SysError(common.LogText("Account email worker panicked (request %s)", requestID))
			}
		}()
		deliver(email, lang, requestID)
	}()
	if retryAfter > 0 {
		common.ApiSuccess(c, gin.H{"retry_after": retryAfter})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": ""})
}

func SendEmailVerification(c *gin.Context) {
	requireEmail, err := passwordRegistrationPolicy()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	settings, err := guard.GetSettings(model.DB.WithContext(c.Request.Context()))
	if err != nil {
		common.ApiErrorT(c, "Registration protection is temporarily unavailable")
		return
	}
	if !requireEmail && !settings.RequireEmail {
		common.ApiErrorT(c, "Email verification for registration is disabled")
		return
	}
	email, err := service.ValidateAccountEmail(c.Query("email"))
	if err != nil {
		writeSecurityOperationError(c, err)
		return
	}
	decision, err := registrationrisk.Evaluate(c, "email", "password", email, 0, false)
	if err != nil {
		common.ApiErrorT(c, "Registration cannot be completed. Please try later or contact support.")
		return
	}
	dispatchAccountEmail(c, email, decision.Settings.ResendSeconds, deliverRegistrationEmail)
}

func deliverRegistrationEmail(email, lang, requestID string) {
	count, err := model.CountUsersByEmail(email)
	if err != nil {
		common.SysError(common.LogText("Registration email lookup failed (request %s)", requestID))
		return
	}
	if count > 0 {
		return
	}
	// Registration may have closed while the lookup was in flight.
	settings, err := guard.GetSettings(model.DB)
	if err != nil {
		common.SysError(common.LogText("Registration settings lookup failed (request %s)", requestID))
		return
	}
	if requireEmail, err := passwordRegistrationPolicy(); err != nil || !(requireEmail || settings.RequireEmail) {
		return
	}
	common.OptionMapRWMutex.RLock()
	systemName := map[string]any{"SystemName": common.SystemName}
	common.OptionMapRWMutex.RUnlock()
	code, err := guard.IssueCode(model.DB, email, time.Now())
	if err != nil {
		if !errors.Is(err, guard.ErrDenied) {
			common.SysError(common.LogText("Registration challenge failed (request %s)", requestID))
		}
		return
	}
	minutes := float64(settings.CodeTTLSeconds) / 60
	subject := i18n.Translate(lang, i18n.MsgEmailVerificationSubject, systemName)
	content := fmt.Sprintf("<p>%s</p><p>%s</p><p>%s</p>",
		i18n.Translate(lang, i18n.MsgEmailVerificationGreeting, systemName),
		i18n.Translate(lang, i18n.MsgEmailVerificationCode, map[string]any{"Code": code}),
		i18n.Translate(lang, i18n.MsgEmailVerificationValidity, map[string]any{"Minutes": minutes}))
	template := common.EmailTemplateData{Type: common.EmailTemplateVerification, Language: lang, Variables: map[string]string{
		"verification_code":  code,
		"expires_in_minutes": strconv.FormatFloat(minutes, 'f', -1, 64),
		"message":            i18n.Translate(lang, i18n.MsgEmailVerificationGreeting, systemName),
	}}
	if err := common.SendEmailWithTemplate(subject, email, content, template); err != nil {
		// A later delivery may already have replaced this code.
		if revokeErr := guard.RevokeCode(model.DB, email, code); revokeErr != nil {
			common.SysError(common.LogText("Registration challenge revocation failed (request %s)", requestID))
		}
		common.SysError(common.LogText("Registration email delivery failed (request %s, error %T)", requestID, err))
	}
}

func SendPasswordResetEmail(c *gin.Context) {
	if !requirePasswordLogin(c) {
		return
	}
	email := model.NormalizeEmail(c.Query("email"))
	if err := common.Validate.Var(email, "required,email"); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	dispatchAccountEmail(c, email, 0, deliverPasswordResetEmail)
}

func deliverPasswordResetEmail(email, lang, requestID string) {
	user, err := model.GetUniqueUserByEmail(email)
	if err != nil {
		if !errors.Is(err, model.ErrEmailNotFound) {
			common.SysError(common.LogText("Password reset email lookup failed (request %s)", requestID))
		}
		return
	}
	storedEmail := model.NormalizeEmail(user.Email)
	if storedEmail == "" || storedEmail != email {
		return
	}
	common.OptionMapRWMutex.RLock()
	enabled, serverAddress := common.PasswordLoginEnabled, system_setting.ServerAddress
	systemName := map[string]any{"SystemName": common.SystemName}
	common.OptionMapRWMutex.RUnlock()
	if !enabled {
		return
	}
	if preferred := user.GetSetting().Language; preferred != "" {
		lang = preferred
	}
	code := common.GenerateVerificationCode(0)
	link := fmt.Sprintf("%s/user/reset?email=%s&token=%s", serverAddress, url.QueryEscape(storedEmail), url.QueryEscape(code))
	linkParams := map[string]any{"Link": link}
	subject := i18n.Translate(lang, i18n.MsgEmailPasswordResetSubject, systemName)
	content := fmt.Sprintf("<p>%s</p><p>%s</p><p>%s </p><p>%s</p>",
		i18n.Translate(lang, i18n.MsgEmailPasswordResetGreeting, systemName),
		i18n.Translate(lang, i18n.MsgEmailPasswordResetLink, linkParams),
		i18n.Translate(lang, i18n.MsgEmailPasswordResetLinkFallback, linkParams),
		i18n.Translate(lang, i18n.MsgEmailPasswordResetValidity, map[string]any{"Minutes": common.VerificationValidMinutes}))
	// Keep the mailbox spelling on file for delivery, including legacy mixed-case local parts.
	common.RegisterVerificationCodeWithKey(storedEmail, code, common.PasswordResetPurpose)
	if err := common.SendEmailWithTemplate(subject, strings.TrimSpace(user.Email), content, common.EmailTemplateData{
		Type: common.EmailTemplatePasswordReset, Language: lang,
		Variables: map[string]string{"reset_url": link, "expires_in_minutes": strconv.Itoa(common.VerificationValidMinutes)},
	}); err != nil {
		common.ConsumeCodeWithKey(storedEmail, code, common.PasswordResetPurpose)
		common.SysError(common.LogText("Password reset email delivery failed (request %s, error %T)", requestID, err))
	}
}

type PasswordResetRequest struct {
	Email string `json:"email"`
	Token string `json:"token"`
}

func ResetPassword(c *gin.Context) {
	if !requirePasswordLogin(c) {
		return
	}
	var req PasswordResetRequest
	err := common.DecodeJson(c.Request.Body, &req)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	req.Email = model.NormalizeEmail(req.Email)
	if req.Email == "" || req.Token == "" {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if !common.ConsumeCodeWithKey(req.Email, req.Token, common.PasswordResetPurpose) {
		common.ApiErrorT(c, "Password reset link is invalid or has expired")
		return
	}
	password := common.GenerateVerificationCode(12)
	err = model.ResetUserPasswordByEmail(req.Email, password)
	if err != nil {
		if errors.Is(err, model.ErrEmailNotFound) || errors.Is(err, model.ErrEmailAmbiguous) {
			common.ApiErrorT(c, "Password reset link is invalid or has expired")
			return
		}
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    password,
	})
	return
}
