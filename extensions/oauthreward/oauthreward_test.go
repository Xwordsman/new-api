package oauthreward

import (
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/oauthreward/policy"
	"github.com/QuantumNous/new-api/extensions/registrationrisk/guard"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/oauth"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestSignupRewardAmountBoundaries(t *testing.T) {
	previous := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = previous })
	for _, tc := range []struct {
		input, amount string
		quota         int
	}{
		{"0", "0", 0}, {" 1.00 ", "1", 500000}, {"0.000002", "0.000002", 1}, {"10000", "10000", 5000000000},
	} {
		amount, quota, err := policy.ParseAmount(tc.input)
		require.NoError(t, err)
		assert.Equal(t, tc.amount, amount)
		assert.Equal(t, tc.quota, quota)
	}
	for _, value := range []string{"-1", "NaN", "Infinity", "1e2", "10000.000002", "100000", "0.000001", "1.0000001", ".5", "01"} {
		_, _, err := policy.ParseAmount(value)
		assert.ErrorIs(t, err, policy.ErrInvalid, value)
	}
	for _, units := range []float64{0, -1, math.NaN(), math.Inf(1), math.MaxFloat64} {
		common.QuotaPerUnit = units
		_, _, err := policy.ParseAmount("1")
		assert.ErrorIs(t, err, policy.ErrInvalid)
	}
}

func rewardDB(t *testing.T, dialect string) *gorm.DB {
	t.Helper()
	require.NoError(t, i18n.Init())
	var driver gorm.Dialector = sqlite.Open(t.TempDir() + "/rewards.db?_pragma=busy_timeout(30000)&_txlock=immediate")
	if dialect != "sqlite" {
		dsn := os.Getenv("OAUTH_REWARD_TEST_" + strings.ToUpper(dialect) + "_DSN")
		require.Contains(t, dsn, "/oauthreward_extension_test?")
		if dialect == "mysql" {
			driver = mysql.Open(dsn)
		} else {
			driver = postgres.New(postgres.Config{DSN: dsn, PreferSimpleProtocol: true})
		}
	}
	db, err := gorm.Open(driver, &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	require.NoError(t, err)
	conn, err := db.DB()
	require.NoError(t, err)
	conn.SetMaxOpenConns(4)
	t.Cleanup(func() { require.NoError(t, conn.Close()) })
	oldDB, oldLog := model.DB, model.LOG_DB
	oldMain, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
	oldRedis, oldBatch, oldRate := common.RedisEnabled, common.BatchUpdateEnabled, common.CriticalRateLimitEnable
	oldQuota, oldUnits, oldSecret := common.QuotaForNewUser, common.QuotaPerUnit, common.SessionSecret
	oldRegister, oldCompleted := model.ReferralRegistrationHook, model.ReferralSignupCompletedHook
	model.DB, model.LOG_DB = db, db
	model.ReferralRegistrationHook, model.ReferralSignupCompletedHook = nil, nil
	common.RedisEnabled, common.BatchUpdateEnabled, common.CriticalRateLimitEnable = false, false, false
	common.QuotaForNewUser, common.QuotaPerUnit, common.SessionSecret = 17, 500000, "oauth-rewards-test-session"
	dbType := common.DatabaseTypeSQLite
	if dialect == "mysql" {
		dbType = common.DatabaseTypeMySQL
	}
	if dialect == "postgres" {
		dbType = common.DatabaseTypePostgreSQL
	}
	common.SetDatabaseTypes(dbType, dbType)
	t.Cleanup(func() {
		model.DB, model.LOG_DB = oldDB, oldLog
		model.ReferralRegistrationHook, model.ReferralSignupCompletedHook = oldRegister, oldCompleted
		common.SetDatabaseTypes(oldMain, oldLogType)
		common.RedisEnabled, common.BatchUpdateEnabled, common.CriticalRateLimitEnable = oldRedis, oldBatch, oldRate
		common.QuotaForNewUser, common.QuotaPerUnit, common.SessionSecret = oldQuota, oldUnits, oldSecret
	})
	for _, table := range []any{&policy.Audit{}, &policy.Reward{}, &policy.Setting{}, &guard.MemberProfile{}, &guard.MemberFinding{}, &guard.Secret{}, &guard.Counter{}, &guard.Challenge{}, &guard.Event{}, &guard.Account{}, &guard.Grant{}, &guard.Reservation{}, &guard.Alert{}, &guard.Audit{}, &guard.Payer{}, &model.UserOAuthBinding{}, &model.CustomOAuthProvider{}, &model.UserSession{}, &model.UserAccessToken{}, &model.AuditLog{}, &model.SystemTask{}, &model.SystemTaskLock{}, &model.User{}, &model.Option{}} {
		require.NoError(t, db.Migrator().DropTable(table))
	}
	// These host models are unchanged from the release before this extension.
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.UserOAuthBinding{}, &model.CustomOAuthProvider{}, &model.Option{}, &model.UserSession{}, &model.UserAccessToken{}, &model.AuditLog{}, &model.SystemTask{}, &model.SystemTaskLock{}))
	require.NoError(t, guard.Migrate(db))
	var version string
	query := "SELECT VERSION()"
	if dialect == "sqlite" {
		query = "SELECT sqlite_version()"
	}
	require.NoError(t, db.Raw(query).Scan(&version).Error)
	t.Logf("database: %s %s", dialect, version)
	return db
}

func registerRewardUser(t *testing.T, db *gorm.DB, key, subject, name string, risk bool, failAfterInsert bool) (model.User, error) {
	t.Helper()
	event := guard.Event{Stage: "register", Source: "oauth-test", Action: "allow", CreatedAt: time.Now().Unix()}
	if risk {
		event.Action, event.Enforced, event.Reasons = "review", true, "unverified-provider-email"
	}
	require.NoError(t, db.Create(&event).Error)
	settings := guard.Defaults()
	settings.BonusEnabled, settings.BonusQuota, settings.HoldReferral = true, 123, false
	decision := &guard.Decision{Event: event, Settings: settings}
	user := model.User{Username: name, Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default"}
	err := db.Transaction(func(tx *gorm.DB) error {
		tx, err := policy.WithSignup(tx, key, "Yaohuo", subject)
		if err != nil {
			return err
		}
		if err := user.InsertWithTx(guard.WithDecision(tx, decision), 0); err != nil {
			return err
		}
		if failAfterInsert {
			return errors.New("OAuth binding failed")
		}
		return nil
	})
	return user, err
}

func TestSignupRewardsDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			if dialect != "sqlite" && os.Getenv("OAUTH_REWARD_TEST_"+strings.ToUpper(dialect)+"_DSN") == "" {
				if os.Getenv("OAUTH_REWARD_TEST_REQUIRE_MATRIX") == "1" {
					t.Fatal("required database is not configured")
				}
				t.Skip("external database not configured")
			}
			db := rewardDB(t, dialect)
			existing := model.User{Username: "pre-extension", Quota: 37, GitHubId: "existing-github", Status: common.UserStatusEnabled}
			require.NoError(t, db.Create(&existing).Error)
			binding := model.UserOAuthBinding{UserId: existing.Id, ProviderId: 7, ProviderUserId: "old-subject"}
			require.NoError(t, db.Create(&binding).Error)
			for range 2 {
				require.NoError(t, Migrate(db))
			}
			var stored model.User
			require.NoError(t, db.First(&stored, existing.Id).Error)
			assert.Equal(t, 37, stored.Quota)
			var preserved model.UserOAuthBinding
			require.NoError(t, db.First(&preserved, binding.Id).Error)
			assert.Equal(t, "old-subject", preserved.ProviderUserId)
			now := time.Now()
			setting, err := policy.SaveSetting(db, 1, policy.Setting{ProviderKey: "custom:7", Enabled: true, AmountUSD: "1"}, now)
			require.NoError(t, err)
			_, err = policy.SaveSetting(db, 1, policy.Setting{ProviderKey: "custom:7", Enabled: true, AmountUSD: "2"}, now)
			assert.ErrorIs(t, err, policy.ErrConflict, "stale saves cannot overwrite a newer amount")
			t.Run("provider identity without email", func(t *testing.T) {
				settings := guard.Defaults()
				settings.Mode, settings.HoldReferral = "enforce", false
				settings.Rules = []guard.Rule{{ID: "oauth-network", Enabled: true, Stage: "register", Signal: "network", WindowSeconds: 3600, Limit: 1, Action: "review"}}
				_, err := guard.SaveSettings(db, settings)
				require.NoError(t, err)
				for _, tc := range []struct {
					name, email, ip, device string
					verified                bool
					action, reason          string
				}{
					{name: "no-email", ip: "10.1.0.10", device: "email-free-browser", action: "allow"},
					{name: "blank-email", email: " \t ", ip: "10.2.0.10", device: "blank-browser", action: "allow"},
					{name: "verified-email", email: "verified@example.org", verified: true, ip: "10.3.0.10", device: "verified-browser", action: "allow"},
					{name: "unverified-email", email: "unverified@example.org", ip: "10.4.0.10", device: "unverified-browser", action: "review", reason: "unverified-provider-email"},
					{name: "network-review", ip: "10.1.0.11", device: "network-browser", action: "review", reason: "oauth-network"},
					{name: "repeated-browser", ip: "10.5.0.10", device: "email-free-browser", action: "deny", reason: "registered-browser"},
					{name: "repeated-ip", ip: "10.1.0.10", device: "new-browser", action: "deny", reason: "ip-registration-limit"},
					{name: "restricted-email", email: "abuse@" + settings.BlockedDomains[0], verified: true, ip: "10.6.0.10", device: "restricted-browser", action: "deny", reason: "email-domain"},
				} {
					t.Run(tc.name, func(t *testing.T) {
						decision, err := guard.Evaluate(db, guard.Input{Stage: "register", Source: "Yaohuo", Email: tc.email, IP: tc.ip, Device: tc.device, VerifiedEmail: tc.verified}, now)
						require.NotNil(t, decision)
						assert.Equal(t, tc.action, decision.Event.Action)
						if tc.reason == "" {
							assert.Empty(t, decision.Event.Reasons)
						} else {
							assert.Contains(t, decision.Event.Reasons, tc.reason)
						}
						if tc.action == "deny" {
							assert.ErrorIs(t, err, guard.ErrDenied)
						} else {
							require.NoError(t, err)
						}
						user := model.User{Username: tc.name, Email: strings.TrimSpace(tc.email), Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default"}
						err = db.Transaction(func(tx *gorm.DB) error {
							tx, err := policy.WithSignup(tx, "custom:7", "Yaohuo", tc.name)
							if err != nil {
								return err
							}
							return user.InsertWithTx(guard.WithDecision(tx, decision), 0)
						})
						if tc.action == "deny" {
							assert.ErrorIs(t, err, guard.ErrDenied, "a denied decision cannot be used to claim a reward")
							var count int64
							require.NoError(t, db.Model(&model.User{}).Where("username = ?", tc.name).Count(&count).Error)
							assert.Zero(t, count)
							require.NoError(t, db.Model(&policy.Reward{}).Where("user_id = ?", user.Id).Count(&count).Error)
							assert.Zero(t, count)
							return
						}
						require.NoError(t, err)
						var stored model.User
						require.NoError(t, db.First(&stored, user.Id).Error)
						var reward policy.Reward
						require.NoError(t, db.First(&reward, "user_id = ?", user.Id).Error)
						if tc.action == "review" {
							assert.Zero(t, stored.Quota)
							assert.Equal(t, "pending", reward.State)
							assert.Equal(t, tc.reason, reward.RiskReason)
							assert.Zero(t, reward.CreditedAt)
						} else {
							assert.Equal(t, 500000, stored.Quota)
							assert.Equal(t, stored.Quota, user.Quota)
							assert.Equal(t, "credited", reward.State)
							assert.Empty(t, reward.RiskReason)
							assert.Positive(t, reward.CreditedAt)
						}
					})
				}
			})
			active, err := registerRewardUser(t, db, "custom:7", "active-subject", "active", false, false)
			require.NoError(t, err)
			assert.Equal(t, 500000, active.Quota, "login response agrees with the stored wallet")
			stored = model.User{}
			require.NoError(t, db.First(&stored, active.Id).Error)
			assert.Equal(t, 500000, stored.Quota)
			var count int64
			require.NoError(t, db.Model(&guard.Grant{}).Where("user_id = ?", active.Id).Count(&count).Error)
			assert.Zero(t, count, "provider reward replaces promotional trial credit")
			duplicate, err := registerRewardUser(t, db, "custom:7", "active-subject", "duplicate", false, false)
			assert.ErrorIs(t, err, policy.ErrConflict)
			require.NoError(t, db.Model(&model.User{}).Where("id = ?", duplicate.Id).Count(&count).Error)
			assert.Zero(t, count, "duplicate identity rolls back the complete account")
			rolledBack, err := registerRewardUser(t, db, "custom:7", "rollback", "rolled-back", false, true)
			require.Error(t, err)
			require.NoError(t, db.Model(&policy.Reward{}).Where("user_id = ?", rolledBack.Id).Count(&count).Error)
			assert.Zero(t, count)
			_, err = registerRewardUser(t, db, "custom:7", "rollback", "retry-binding", false, false)
			require.NoError(t, err, "rolled-back binding does not consume the gift identity")
			pending, err := registerRewardUser(t, db, "custom:7", "pending", "pending", true, false)
			require.NoError(t, err)
			assert.Zero(t, pending.Quota)
			var reward policy.Reward
			require.NoError(t, db.First(&reward, "user_id = ?", pending.Id).Error)
			assert.Equal(t, "pending", reward.State)
			assert.Equal(t, "unverified-provider-email", reward.RiskReason)
			setting.Enabled, setting.AmountUSD = false, "9"
			_, err = policy.SaveSetting(db, 1, setting, now)
			require.NoError(t, err)
			require.NoError(t, db.Model(&guard.Account{}).Where("user_id = ?", pending.Id).Update("state", "active").Error)
			for range 2 {
				require.NoError(t, Migrate(db))
			}
			require.NoError(t, db.First(&reward, "user_id = ?", pending.Id).Error)
			assert.Equal(t, "pending", reward.State, "risk release and migrations must not auto-credit a pending gift")
			assert.Equal(t, "1", reward.AmountUSD, "pending reward retains its original USD amount")
			var wg sync.WaitGroup
			start := make(chan struct{})
			results := make(chan error, 2)
			for range 2 {
				wg.Go(func() {
					<-start
					_, err := policy.Review(db, 1, pending.Id, true, "Verified signup", now)
					results <- err
				})
			}
			close(start)
			wg.Wait()
			close(results)
			successes := 0
			for err := range results {
				if err == nil {
					successes++
				} else {
					assert.ErrorIs(t, err, policy.ErrConflict)
				}
			}
			assert.Equal(t, 1, successes, "concurrent approval credits once")
			stored = model.User{}
			require.NoError(t, db.First(&stored, pending.Id).Error)
			assert.Equal(t, 500000, stored.Quota, "approval uses the saved amount despite setting changes")
			_, err = policy.SaveSetting(db, 1, policy.Setting{ProviderKey: "custom:8", Enabled: true, AmountUSD: "1"}, now)
			require.NoError(t, err)
			_, err = registerRewardUser(t, db, "custom:8", "active-subject", "other-provider", false, false)
			require.NoError(t, err, "subjects belong to their provider namespace")
			for _, reason := range []string{"banned", "deleted", "overflow", "reject"} {
				user, err := registerRewardUser(t, db, "custom:8", reason, reason, true, false)
				require.NoError(t, err)
				switch reason {
				case "banned":
					require.NoError(t, db.Model(&model.User{}).Where("id = ?", user.Id).Update("status", common.UserStatusDisabled).Error)
				case "deleted":
					require.NoError(t, db.Delete(&user).Error)
				case "overflow":
					require.NoError(t, db.Model(&model.User{}).Where("id = ?", user.Id).Update("quota", common.MaxWalletQuota).Error)
				}
				credited, err := policy.Review(db, 1, user.Id, reason != "reject", "Manual decision", now)
				if reason == "reject" {
					require.NoError(t, err)
				} else {
					assert.ErrorIs(t, err, policy.ErrWallet)
				}
				assert.Zero(t, credited)
				reward = policy.Reward{}
				require.NoError(t, db.First(&reward, "user_id = ?", user.Id).Error)
				if reason == "reject" {
					assert.Equal(t, "rejected", reward.State)
				} else {
					assert.Equal(t, "pending", reward.State)
				}
			}
			_, err = policy.SaveSetting(db, 1, policy.Setting{ProviderKey: "custom:9", Enabled: true, AmountUSD: "0"}, now)
			require.NoError(t, err)
			zero, err := registerRewardUser(t, db, "custom:9", "zero", "zero", false, false)
			require.NoError(t, err)
			assert.Zero(t, zero.Quota)
			require.NoError(t, db.Model(&guard.Grant{}).Where("user_id = ?", zero.Id).Count(&count).Error)
			assert.Zero(t, count)
			disabled, err := registerRewardUser(t, db, "custom:7", "disabled", "disabled", false, false)
			require.NoError(t, err)
			var trial guard.Grant
			require.NoError(t, db.First(&trial, "user_id = ?", disabled.Id).Error)
			assert.Equal(t, 123, trial.Total, "disabled provider retains existing trial behavior")
			base := model.User{Username: "default-credit", Status: common.UserStatusEnabled}
			require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
				tx, err := policy.WithSignup(tx, "builtin:github_id", "GitHub", "base")
				if err != nil {
					return err
				}
				return base.InsertWithTx(tx, 0)
			}))
			assert.Equal(t, 17, base.Quota, "unconfigured providers retain global signup balance")
			testRewardAdminAPI(t, db, now)
		})
	}
}

func testRewardAdminAPI(t *testing.T, db *gorm.DB, now time.Time) {
	t.Helper()
	config := model.CustomOAuthProvider{Name: "Yaohuo", Slug: "reward-test-yaohuo", Enabled: false, ClientSecret: "must-never-leak"}
	require.NoError(t, db.Create(&config).Error)
	key := "custom:" + fmt.Sprint(config.Id)
	saved, err := policy.SaveSetting(db, 1, policy.Setting{ProviderKey: key, Enabled: true, AmountUSD: "1"}, now)
	require.NoError(t, err)
	require.NoError(t, db.Model(&config).Updates(map[string]any{"name": "Renamed provider", "slug": "reward-renamed"}).Error)
	providers, err := Catalog(db)
	require.NoError(t, err)
	found := false
	for _, p := range providers {
		if p.ProviderKey == key {
			found = true
			assert.Equal(t, "1", p.AmountUSD)
			assert.Equal(t, "Renamed provider", p.Name)
		}
	}
	assert.True(t, found)
	root := model.User{Username: "reward-root", AffCode: "reward-root-code", Role: common.RoleRootUser, Status: common.UserStatusEnabled, AuthVersion: 1}
	require.NoError(t, db.Create(&root).Error)
	ordinary := model.User{Username: "reward-member", AffCode: "reward-member-code", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AuthVersion: 1}
	require.NoError(t, db.Create(&ordinary).Error)
	rootSession, err := service.CreateLoginSession(root.Id, "oauth-test", "127.0.0.1", "reward-test")
	require.NoError(t, err)
	memberSession, err := service.CreateLoginSession(ordinary.Id, "oauth-test", "127.0.0.1", "reward-test")
	require.NoError(t, err)
	gin.SetMode(gin.TestMode)
	router := gin.New()
	RegisterRoutes(router.Group("/api"))
	request := func(method, path, body, token, origin string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, "https://reward.example/api/extensions/oauth-rewards/admin"+path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		return w
	}
	assert.Equal(t, http.StatusUnauthorized, request("GET", "/providers", "", "", "").Code)
	assert.Equal(t, http.StatusForbidden, request("GET", "/providers", "", memberSession.AccessToken, "").Code)
	for _, origin := range []string{"", "https://evil.example"} {
		assert.Equal(t, http.StatusForbidden, request("PUT", "/settings", `{}`, rootSession.AccessToken, origin).Code)
		assert.Equal(t, http.StatusForbidden, request("POST", "/review", `{}`, rootSession.AccessToken, origin).Code)
	}
	response := request("GET", "/providers", "", rootSession.AccessToken, "")
	assert.Contains(t, response.Body.String(), `"success":true`)
	assert.NotContains(t, response.Body.String(), config.ClientSecret)
	assert.NotContains(t, response.Body.String(), "client_secret")
	for _, body := range []string{`{"provider_key":"nonexistent","amount_usd":"1"}`, `{"provider_key":"builtin:telegram_id","amount_usd":"1"}`, strings.Repeat("x", 4097)} {
		assert.Contains(t, request("PUT", "/settings", body, rootSession.AccessToken, "https://reward.example").Body.String(), `"success":false`)
	}
	saved.AmountUSD, saved.Quota = "2", math.MaxInt
	body, err := common.Marshal(saved)
	require.NoError(t, err)
	assert.Contains(t, request("PUT", "/settings", string(body), rootSession.AccessToken, "https://reward.example").Body.String(), `"success":true`)
	var current policy.Setting
	require.NoError(t, db.First(&current, "provider_key = ?", key).Error)
	assert.Equal(t, 1000000, current.Quota, "server derives the quota instead of trusting input")
	response = request("GET", "/records?state=credited&user_id=1", "", rootSession.AccessToken, "")
	assert.Contains(t, response.Body.String(), `"total":0`)
	assert.Contains(t, request("GET", "/records?state=invalid", "", rootSession.AccessToken, "").Body.String(), `"success":false`)
	assert.Contains(t, request("POST", "/review", `{"user_id":1}`, rootSession.AccessToken, "https://reward.example").Body.String(), `"success":false`)
	assert.Equal(t, "builtin:github_id", ProviderKey(&oauth.GitHubProvider{}))

	// Public login cards follow the same saved settings without exposing the
	// administrative revision, updater, credentials, or reward records.
	priorGitHub, priorTelegram := common.GitHubOAuthEnabled, common.TelegramOAuthEnabled
	common.GitHubOAuthEnabled, common.TelegramOAuthEnabled = true, true
	t.Cleanup(func() { common.GitHubOAuthEnabled, common.TelegramOAuthEnabled = priorGitHub, priorTelegram })
	_, err = policy.SaveSetting(db, 1, policy.Setting{ProviderKey: "builtin:github_id", Enabled: true, AmountUSD: "0.000002"}, now)
	require.NoError(t, err)
	// Legacy/inconsistent settings for a login-only provider must not be advertised.
	require.NoError(t, db.Create(&policy.Setting{ProviderKey: "builtin:telegram_id", Enabled: true, AmountUSD: "1"}).Error)
	public, err := PublicSignupRewards(db, true)
	require.NoError(t, err)
	assert.Equal(t, map[string]string{"builtin:github_id": "0.000002"}, public, "disabled custom login and login-only Telegram are omitted")
	config.Name, config.Slug, config.Enabled = "Renamed provider", "reward-renamed", true
	require.NoError(t, db.Model(&config).Update("enabled", true).Error)
	require.NoError(t, oauth.RegisterCustom(config.Slug, oauth.NewGenericOAuthProvider(&config)))
	t.Cleanup(func() { oauth.Unregister(config.Slug) })
	public, err = PublicSignupRewards(db, true)
	require.NoError(t, err)
	assert.Equal(t, map[string]string{key: "2", "builtin:github_id": "0.000002"}, public)
	encoded, err := common.Marshal(public)
	require.NoError(t, err)
	assert.NotContains(t, string(encoded), config.ClientSecret)
	assert.NotContains(t, string(encoded), "updated_by")
	public, err = PublicSignupRewards(db, false)
	require.NoError(t, err)
	assert.Empty(t, public, "registration disabled suppresses signup offers")
	public, err = PublicSignupRewards(nil, true)
	require.NoError(t, err)
	assert.Empty(t, public, "status remains usable without database initialization")
	current.Enabled = false
	_, err = policy.SaveSetting(db, 1, current, now)
	require.NoError(t, err)
	public, err = PublicSignupRewards(db, true)
	require.NoError(t, err)
	assert.NotContains(t, public, key, "disabling a reward removes its public badge")
}
