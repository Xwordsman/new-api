package luckydraw_test

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	payments "github.com/QuantumNous/new-api/extensions/checkin/policy"
	"github.com/QuantumNous/new-api/extensions/luckydraw"
	"github.com/QuantumNous/new-api/extensions/luckydraw/policy"
	"github.com/QuantumNous/new-api/extensions/referral/ledger"
	"github.com/QuantumNous/new-api/extensions/registrationrisk/guard"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	mysqldriver "github.com/go-sql-driver/mysql"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"
)

func openLuckyDB(t *testing.T, migrateExtension bool) *gorm.DB {
	t.Helper()
	require.NoError(t, i18n.Init())
	gin.SetMode(gin.TestMode)
	dialect := os.Getenv("LUCKY_TEST_DIALECT")
	if dialect == "" {
		dialect = "sqlite"
	}
	require.Contains(t, []string{"sqlite", "mysql", "postgres"}, dialect)
	dsn := "local"
	if dialect != "sqlite" {
		dsn = os.Getenv("LUCKY_TEST_" + strings.ToUpper(dialect) + "_DSN")
		require.NotEmpty(t, dsn, "configure a disposable check-in test database")
		if dialect == "mysql" {
			config, err := mysqldriver.ParseDSN(dsn)
			require.NoError(t, err)
			require.Equal(t, "luckydraw_extension_test", config.DBName)
		} else {
			parsed, err := url.Parse(dsn)
			require.NoError(t, err)
			require.Contains(t, []string{"postgres", "postgresql"}, parsed.Scheme)
			require.Equal(t, "/luckydraw_extension_test", parsed.Path)
		}
	}

	oldDB, oldLog := model.DB, model.LOG_DB
	oldMainType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
	oldMaster, oldSQLite := common.IsMasterNode, common.SQLitePath
	oldRedis, oldMemory, oldRate := common.RedisEnabled, common.MemoryCacheEnabled, common.CriticalRateLimitEnable
	oldSecret, oldSecure, oldTrusted := common.SessionSecret, common.SessionCookieSecure, common.SessionCookieTrustedURLs
	oldTurnstile, oldSiteKey, oldTurnstileSecret := common.TurnstileCheckEnabled, common.TurnstileSiteKey, common.TurnstileSecretKey
	oldTransport := http.DefaultTransport
	oldReferral, oldRegistration := model.ReferralPaymentHook, model.RegistrationPaymentHook
	oldPayment, oldSubscription, oldRefund := model.CheckinPaymentHook, model.CheckinSubscriptionPaymentHook, model.CheckinRefundHook
	oldRedemption := model.CheckinRedemptionPaymentHook
	oldChanged := payments.PaymentChanged
	payments.PaymentChanged = nil
	common.OptionMapRWMutex.Lock()
	oldOptions := common.OptionMap
	common.OptionMap = map[string]string{}
	common.OptionMapRWMutex.Unlock()
	common.RedisEnabled, common.MemoryCacheEnabled, common.CriticalRateLimitEnable = false, false, false
	common.SessionSecret, common.SessionCookieSecure, common.SessionCookieTrustedURLs = "checkin-test-session-secret", false, nil
	common.TurnstileCheckEnabled, common.TurnstileSiteKey, common.TurnstileSecretKey = false, "", ""
	model.ReferralPaymentHook, model.RegistrationPaymentHook = nil, nil
	common.IsMasterNode = false
	common.SQLitePath = filepath.ToSlash(filepath.Join(t.TempDir(), "checkin.db")) + "?_pragma=busy_timeout(30000)&_pragma=journal_mode(WAL)&_txlock=immediate"
	t.Setenv("SQL_DSN", dsn)
	t.Setenv("LOG_SQL_DSN", "")
	t.Setenv("SQL_MAX_LIFETIME", "0")
	t.Cleanup(func() {
		model.DB, model.LOG_DB = oldDB, oldLog
		common.SetDatabaseTypes(oldMainType, oldLogType)
		common.IsMasterNode, common.SQLitePath = oldMaster, oldSQLite
		common.RedisEnabled, common.MemoryCacheEnabled, common.CriticalRateLimitEnable = oldRedis, oldMemory, oldRate
		common.SessionSecret, common.SessionCookieSecure, common.SessionCookieTrustedURLs = oldSecret, oldSecure, oldTrusted
		common.TurnstileCheckEnabled, common.TurnstileSiteKey, common.TurnstileSecretKey = oldTurnstile, oldSiteKey, oldTurnstileSecret
		http.DefaultTransport = oldTransport
		model.ReferralPaymentHook, model.RegistrationPaymentHook = oldReferral, oldRegistration
		model.CheckinPaymentHook, model.CheckinSubscriptionPaymentHook, model.CheckinRefundHook = oldPayment, oldSubscription, oldRefund
		model.CheckinRedemptionPaymentHook = oldRedemption
		payments.PaymentChanged = oldChanged
		common.OptionMapRWMutex.Lock()
		common.OptionMap = oldOptions
		common.OptionMapRWMutex.Unlock()
	})
	require.NoError(t, model.InitDB())
	db := model.DB.Session(&gorm.Session{Logger: gormlogger.Default.LogMode(gormlogger.Silent)})
	model.DB, model.LOG_DB = db, db
	connection, err := db.DB()
	require.NoError(t, err)
	connection.SetMaxOpenConns(8)
	connection.SetMaxIdleConns(8)
	t.Cleanup(func() { require.NoError(t, connection.Close()) })
	if dialect != "sqlite" {
		query := "SELECT DATABASE()"
		if dialect == "postgres" {
			query = "SELECT current_database()"
		}
		var actual string
		require.NoError(t, db.Raw(query).Scan(&actual).Error)
		require.Equal(t, "luckydraw_extension_test", actual, "refuse to alter a non-test database")
	}
	var version string
	query := "SELECT version()"
	if dialect == "sqlite" {
		query = "SELECT sqlite_version()"
	}
	require.NoError(t, db.Raw(query).Scan(&version).Error)
	t.Logf("database: %s %s", dialect, version)

	tables := []any{
		&policy.ChancePayment{}, &policy.ChanceAdjustment{}, &policy.Settings{}, &policy.Account{}, &policy.Pool{}, &policy.Stock{}, &policy.Record{}, &policy.Audit{},
		&payments.PaymentRefund{}, &payments.PaymentRecord{}, &payments.Audit{}, &payments.Account{}, &payments.Settings{},
		&model.Checkin{}, &guard.Account{}, &model.UserSession{}, &model.UserAccessToken{},
		&model.UserSubscription{}, &model.SubscriptionPlan{}, &model.SubscriptionOrder{}, &model.TopUp{},
		&model.AuditLog{}, &model.Log{}, &model.Option{}, &model.User{},
	}
	for _, table := range tables {
		require.NoError(t, db.Migrator().DropTable(table))
	}
	hostTables := []any{&model.User{}, &model.TopUp{}, &model.SubscriptionOrder{}, &model.UserSession{}, &model.UserAccessToken{}, &model.Option{}, &model.AuditLog{}, &model.Log{}, &guard.Account{}}
	if migrateExtension {
		hostTables = append(hostTables, &model.Checkin{})
	}
	require.NoError(t, db.AutoMigrate(hostTables...))
	require.NoError(t, payments.Migrate(db))
	if migrateExtension {
		require.NoError(t, policy.Migrate(db))
	}
	return db
}

func luckyUser(t *testing.T, db *gorm.DB, role int) model.User {
	t.Helper()
	name := "ld" + strings.ReplaceAll(common.GetUUID(), "-", "")[:12]
	user := model.User{Username: name, AffCode: name, Role: role, Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1}
	require.NoError(t, db.Create(&user).Error)
	return user
}

func luckySettings(t *testing.T, db *gorm.DB, edit func(*policy.Settings)) policy.Settings {
	t.Helper()
	s, err := policy.GetSettings(db)
	require.NoError(t, err)
	edit(&s)
	saved, err := policy.UpdateSettings(db, s, 1)
	require.NoError(t, err)
	return saved
}

func payable(s *policy.Settings) {
	s.Enabled, s.ThresholdAmount, s.Timezone = true, "50", "UTC"
	for i := range s.Prizes {
		s.Prizes[i].Weight = 0
	}
	s.Prizes[1].Weight, s.Prizes[1].Quota = policy.ProbabilityTotal, 100
}

func TestLuckyExactOddsAndValidation(t *testing.T) {
	s, err := policy.DefaultSettings()
	require.NoError(t, err)
	require.NoError(t, policy.ValidateSettings(s))
	for _, tc := range []struct{ n, index int }{{0, 0}, {699999, 0}, {700000, 1}, {899999, 1}, {900000, 2}, {999999, 5}} {
		p, err := policy.SelectPrize(s.Prizes, tc.n)
		require.NoError(t, err)
		assert.Equal(t, s.Prizes[tc.index].ID, p.ID)
	}
	for _, n := range []int{-1, 1000000} {
		_, err := policy.SelectPrize(s.Prizes, n)
		assert.ErrorIs(t, err, policy.ErrInvalid)
	}
	for _, tc := range []struct {
		name string
		edit func(*policy.Settings)
	}{
		{"bad total", func(s *policy.Settings) { s.Prizes[0].Weight-- }},
		{"duplicate", func(s *policy.Settings) { s.Prizes[1].ID = s.Prizes[0].ID }},
		{"case-insensitive stock identity", func(s *policy.Settings) { s.Prizes[1].ID = strings.ToUpper(s.Prizes[0].ID) }},
		{"negative", func(s *policy.Settings) { s.Prizes[1].Quota = -1 }},
		{"no-win", func(s *policy.Settings) { s.Prizes[0].Kind = "none"; s.Prizes[0].Quota = 0 }},
		{"excess quota", func(s *policy.Settings) { s.Prizes[1].Quota = common.MaxWalletQuota + 1 }},
		{"unsafe group", func(s *policy.Settings) { s.AllowedGroups = "default, other" }},
		{"schedule", func(s *policy.Settings) { s.StartsAt, s.EndsAt = 100, 99 }},
		{"timezone", func(s *policy.Settings) { s.Timezone = "Local" }},
		{"zero threshold", func(s *policy.Settings) { s.ThresholdAmount = "0" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			candidate, _ := policy.DefaultSettings()
			tc.edit(&candidate)
			assert.ErrorIs(t, policy.ValidateSettings(candidate), policy.ErrInvalid)
		})
	}
}

func TestLuckyMigrationPreservesExistingAndAwardedData(t *testing.T) {
	for _, origin := range []string{"fresh", "prefeature-main"} {
		t.Run(origin, func(t *testing.T) {
			db := openLuckyDB(t, false)
			var user model.User
			if origin != "fresh" {
				user = luckyUser(t, db, common.RoleCommonUser)
				require.NoError(t, db.Model(&user).UpdateColumn("quota", 1234567890123).Error)
				require.NoError(t, db.Create(&model.Option{Key: "existing-site-option", Value: "保留站点设置"}).Error)
				require.NoError(t, db.AutoMigrate(&model.Checkin{}))
				require.NoError(t, db.Create(&model.Checkin{UserId: user.Id, CheckinDate: "2026-01-01", QuotaAwarded: 123, CreatedAt: 1}).Error)
				require.NoError(t, payments.RecordPayment(db, user.Id, "before-upgrade", "stripe", ledger.Payment{Amount: "100", Currency: "CNY", PaidAt: 1000000000}))
			}
			for range 2 {
				require.NoError(t, luckydraw.Migrate(db))
			}
			s, err := policy.GetSettings(db)
			require.NoError(t, err)
			assert.False(t, s.Enabled)
			if origin != "fresh" {
				var saved model.User
				require.NoError(t, db.First(&saved, user.Id).Error)
				assert.Equal(t, 1234567890123, saved.Quota)
				var option model.Option
				require.NoError(t, db.First(&option).Error)
				assert.Equal(t, "保留站点设置", option.Value)
				var c model.Checkin
				require.NoError(t, db.First(&c).Error)
				assert.Equal(t, 123, c.QuotaAwarded)
				assert.Error(t, db.Create(&model.Checkin{UserId: user.Id, CheckinDate: "2026-01-01"}).Error)
				var p payments.PaymentRecord
				require.NoError(t, db.First(&p).Error)
				assert.Equal(t, "100", p.Amount)
			} else {
				user = luckyUser(t, db, common.RoleCommonUser)
			}
			s = luckySettings(t, db, payable)
			giveChances(t, db, user.Id, 1)
			result, err := policy.Draw(db, user.Id, "migration-request-01", s.Version, time.Now(), false)
			require.NoError(t, err)
			for range 2 {
				require.NoError(t, luckydraw.Migrate(db))
			}
			restored, err := policy.ResultFor(db, user.Id, result.Record.RequestKey)
			require.NoError(t, err)
			require.NotNil(t, restored)
			assert.Equal(t, result.Record, restored.Record)
			require.True(t, db.Migrator().HasIndex(&policy.Record{}, "idx_lucky_request"))
			duplicate := result.Record
			duplicate.ID = 0
			assert.Error(t, db.Create(&duplicate).Error)
			var stock policy.Stock
			require.NoError(t, db.First(&stock, "prize_id = ?", s.Prizes[1].ID).Error)
			assert.EqualValues(t, 1, stock.Awarded)
			loaded, err := policy.GetSettings(db)
			require.NoError(t, err)
			assert.Equal(t, s, loaded)
		})
	}
}

func TestLuckyConcurrentIdempotencyAndAccumulatedLimits(t *testing.T) {
	db := openLuckyDB(t, true)
	user := luckyUser(t, db, common.RoleCommonUser)
	other := luckyUser(t, db, common.RoleCommonUser)
	s := luckySettings(t, db, payable)
	now := time.Now()
	giveChances(t, db, user.Id, 1)
	giveChances(t, db, other.Id, 1)
	var wg sync.WaitGroup
	results := make([]*policy.Result, 4)
	errs := make([]error, 4)
	for i := range results {
		wg.Go(func() {
			results[i], errs[i] = model.UserLuckyDraw(t.Context(), user.Id, "same-request-0001", s.Version, false)
		})
	}
	wg.Wait()
	fresh := 0
	for i, r := range results {
		require.NoError(t, errs[i])
		require.NotNil(t, r)
		assert.Equal(t, results[0].Record.ID, r.Record.ID)
		if !r.Replay {
			fresh++
		}
	}
	assert.Equal(t, 1, fresh)
	_, err := policy.ResultFor(db, other.Id, "same-request-0001")
	require.NoError(t, err)
	missing, err := policy.ResultFor(db, other.Id, "same-request-0001")
	require.NoError(t, err)
	assert.Nil(t, missing)
	_, err = model.UserLuckyDraw(t.Context(), user.Id, "another-request-01", s.Version, false)
	assert.ErrorIs(t, err, policy.ErrAttempts)
	_, total, err := model.GetUserLogs(user.Id, model.LogFilter{Type: model.LogTypeSystem}, 0, 10)
	require.NoError(t, err)
	assert.EqualValues(t, 1, total, "concurrent replays and rejected draws must not log extra credits")
	s = luckySettings(t, db, func(s *policy.Settings) { s.Enabled = false; s.Prizes[1].Quota = 200; s.Prizes[1].Name = "Changed" })
	replay, err := policy.Draw(db, user.Id, "same-request-0001", 1, now, false)
	require.NoError(t, err)
	assert.True(t, replay.Replay)
	assert.Equal(t, 100, replay.Record.QuotaAwarded)
	assert.NotEqual(t, "Changed", replay.Prizes[1].Name)
	_, err = policy.Draw(db, user.Id, "new-disabled-key-01", s.Version, now, false)
	assert.ErrorIs(t, err, policy.ErrDisabled)
	s = luckySettings(t, db, func(s *policy.Settings) { s.Enabled = true; s.Timezone = "America/Los_Angeles" })
	_, err = policy.Draw(db, user.Id, "timezone-request01", s.Version, now, false)
	assert.ErrorIs(t, err, policy.ErrAttempts)
	_, err = policy.Draw(db, user.Id, "next-day-request01", s.Version, now.Add(30*24*time.Hour), false)
	assert.ErrorIs(t, err, policy.ErrAttempts)
	var wallet model.User
	require.NoError(t, db.First(&wallet, user.Id).Error)
	assert.Equal(t, 100, wallet.Quota)
	// Multiple distinct requests compete for one accumulated chance.
	for i := range results {
		wg.Go(func() {
			results[i], errs[i] = policy.Draw(db, other.Id, fmt.Sprintf("distinct-key-%016d", i), s.Version, now, false)
		})
	}
	wg.Wait()
	fresh = 0
	for _, err := range errs {
		if err == nil {
			fresh++
		} else {
			assert.ErrorIs(t, err, policy.ErrAttempts)
		}
	}
	assert.Equal(t, 1, fresh)
}

func TestLuckyExhaustionNeverConsumesAnAttemptOrChangesOdds(t *testing.T) {
	db := openLuckyDB(t, true)
	now := time.Now()
	for _, tc := range []struct {
		name string
		want error
		edit func(*policy.Settings)
	}{
		{"daily budget", policy.ErrBudget, func(s *policy.Settings) { s.DailyBudgetQuota = 150 }},
		{"total budget", policy.ErrBudget, func(s *policy.Settings) { s.TotalBudgetQuota = 150 }},
		{"user cap", policy.ErrCap, func(s *policy.Settings) { s.UserCapQuota = 150 }},
		{"stock", policy.ErrStock, func(s *policy.Settings) { s.Prizes[1].Stock = 1 }},
		{"wallet", policy.ErrWallet, func(s *policy.Settings) {}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			user := luckyUser(t, db, common.RoleCommonUser)
			// Reset the shared activity pool between independent cases.
			require.NoError(t, db.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&policy.Stock{}).Error)
			require.NoError(t, db.Model(&policy.Pool{}).Where("id = ?", 1).Updates(map[string]any{"total_quota": 0, "daily_quota": 0}).Error)
			giveChances(t, db, user.Id, 3)
			s := luckySettings(t, db, func(s *policy.Settings) {
				payable(s)
				s.DailyAttempts = 3
				s.DailyBudgetQuota, s.TotalBudgetQuota, s.UserCapQuota = 0, 0, 0
				s.Prizes[1].Stock = 0
				tc.edit(s)
			})
			_, err := policy.Draw(db, user.Id, "first-request-0001", s.Version, now, false)
			require.NoError(t, err)
			if tc.name == "wallet" {
				require.NoError(t, db.Model(&model.User{}).Where("id = ?", user.Id).UpdateColumn("quota", common.MaxWalletQuota-50).Error)
			}
			// Even a one-in-a-million credit prize must remain fully payable.
			s = luckySettings(t, db, func(s *policy.Settings) { s.Prizes[0].Weight = 999999; s.Prizes[0].Quota = 1; s.Prizes[1].Weight = 1 })
			_, err = policy.Draw(db, user.Id, "second-request-001", s.Version, now, false)
			assert.ErrorIs(t, err, tc.want)
			var account policy.Account
			require.NoError(t, db.First(&account, "user_id = ?", user.Id).Error)
			assert.EqualValues(t, 1, account.SpentChances)
			assert.Equal(t, 100, account.TotalQuota)
			var count int64
			require.NoError(t, db.Model(&policy.Record{}).Where("user_id = ?", user.Id).Count(&count).Error)
			assert.EqualValues(t, 1, count)
			d, err := policy.Dashboard(db, user.Id, now)
			require.NoError(t, err)
			assert.False(t, d.Drawable)
		})
	}
}

func TestLuckyPaymentQualificationRefundsAndAccessRules(t *testing.T) {
	db := openLuckyDB(t, true)
	user := luckyUser(t, db, common.RoleCommonUser)
	now := time.Now()
	s := luckySettings(t, db, payable)
	_, err := policy.Draw(db, user.Id, "gift-not-payment01", s.Version, now, false)
	assert.ErrorIs(t, err, policy.ErrAttempts)
	giveChances(t, db, user.Id, 5)
	s = luckySettings(t, db, func(s *policy.Settings) { s.EligibilityDays = 0; s.AllowedGroups = "vip" })
	_, err = policy.Draw(db, user.Id, "wrong-group-key001", s.Version, now, false)
	assert.ErrorIs(t, err, policy.ErrGroup)
	s = luckySettings(t, db, func(s *policy.Settings) { s.AllowedGroups = "default" })
	_, err = policy.UpdateAccount(db, user.Id, 1, "paused", "duplicate account review")
	require.NoError(t, err)
	_, err = policy.Draw(db, user.Id, "paused-request001", s.Version, now, false)
	assert.ErrorIs(t, err, policy.ErrPaused)
	_, err = policy.UpdateAccount(db, user.Id, 1, "active", "review completed")
	require.NoError(t, err)
	risk := guard.Account{UserID: user.Id, State: "review"}
	require.NoError(t, db.Create(&risk).Error)
	_, err = policy.Draw(db, user.Id, "risk-review-key001", s.Version, now, false)
	assert.ErrorIs(t, err, policy.ErrRisk)
	s = luckySettings(t, db, func(s *policy.Settings) { s.FollowRegistrationRisk = false; s.StartsAt = now.Add(time.Hour).Unix() })
	_, err = policy.Draw(db, user.Id, "scheduled-request1", s.Version, now, false)
	assert.ErrorIs(t, err, policy.ErrSchedule)
	s = luckySettings(t, db, func(s *policy.Settings) { s.StartsAt = 0; s.RequireTurnstile = true })
	_, err = policy.Draw(db, user.Id, "captcha-request001", s.Version, now, false)
	assert.ErrorIs(t, err, policy.ErrVerifyConfig)
	common.TurnstileCheckEnabled, common.TurnstileSiteKey, common.TurnstileSecretKey = true, "test-site", "test-secret"
	_, err = policy.Draw(db, user.Id, "captcha-request001", s.Version, now, false)
	assert.ErrorIs(t, err, policy.ErrVerify)
	_, err = policy.Draw(db, user.Id, "captcha-request001", s.Version, now, true)
	require.NoError(t, err)
	_, err = policy.Draw(db, user.Id, "stale-version-0001", s.Version-1, now, true)
	assert.ErrorIs(t, err, policy.ErrConflict)
	_, err = policy.UpdateSettings(db, policy.Settings{}, 1)
	assert.ErrorIs(t, err, policy.ErrInvalid)
	_, err = policy.UpdateSettings(db, s, 1)
	require.NoError(t, err)
	_, err = policy.UpdateSettings(db, s, 1)
	assert.ErrorIs(t, err, policy.ErrConflict)
}

func luckyToken(t *testing.T, db *gorm.DB, user model.User) string {
	t.Helper()
	session := model.UserSession{SID: fmt.Sprintf("lucky-http-%d", user.Id), UserID: user.Id, Version: 1, UserAuthVersion: user.AuthVersion, Status: model.UserSessionStatusActive, RefreshHash: strings.Repeat("0", 64), LoginMethod: "password", LastActiveAt: time.Now().Unix(), ExpiresAt: time.Now().Unix() + 3600}
	require.NoError(t, model.CreateUserSession(&session))
	token, _, err := service.IssueAccessToken(service.AuthIdentity{UserID: user.Id, SessionID: session.SID, UserAuthVersion: user.AuthVersion, SessionVersion: 1})
	require.NoError(t, err)
	return token
}

func TestLuckyHTTPAuthorityHistoryIsolationAndReplay(t *testing.T) {
	db := openLuckyDB(t, true)
	s := luckySettings(t, db, payable)
	root := luckyUser(t, db, common.RoleRootUser)
	user := luckyUser(t, db, common.RoleCommonUser)
	other := luckyUser(t, db, common.RoleCommonUser)
	giveChances(t, db, user.Id, 1)
	rootToken, token, otherToken := luckyToken(t, db, root), luckyToken(t, db, user), luckyToken(t, db, other)
	router := gin.New()
	luckydraw.RegisterRoutes(router.Group("/api"))
	request := func(method, path, bearer string, body []byte) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, "http://lucky.example/api/extensions/lucky-draw/"+path, bytes.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", "http://lucky.example")
		if bearer != "" {
			r.Header.Set("Authorization", "Bearer "+bearer)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		return w
	}
	for _, path := range []string{"dashboard", "history", "winners", "result/unknown-request01", "settings", "records", "summary", "accounts", "audit", "chance-payments", "adjustments"} {
		assert.NotEqual(t, 200, request("GET", path, "", nil).Code)
	}
	for _, path := range []string{"settings", "records", "summary", "accounts", "audit", "chance-payments", "adjustments"} {
		assert.NotEqual(t, 200, request("GET", path, token, nil).Code)
		assert.Equal(t, 200, request("GET", path, rootToken, nil).Code)
	}
	settings := request("GET", "settings", rootToken, nil)
	var settingsResponse struct {
		Data policy.Settings `json:"data"`
	}
	require.NoError(t, common.Unmarshal(settings.Body.Bytes(), &settingsResponse))
	assert.Equal(t, s.Prizes, settingsResponse.Data.Prizes, "administrators retain exact prize weights")
	body, err := common.Marshal(map[string]any{"request_key": "http-request-0001", "version": s.Version})
	require.NoError(t, err)
	for _, origin := range []string{"", "http://untrusted.example"} {
		r := httptest.NewRequest("POST", "http://lucky.example/api/extensions/lucky-draw/draw", bytes.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer "+token)
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		assert.Equal(t, http.StatusForbidden, w.Code)
	}
	awarded := request("POST", "draw", token, body)
	assert.Equal(t, 200, awarded.Code)
	adminToken := luckyToken(t, db, luckyUser(t, db, common.RoleAdminUser))
	assert.Equal(t, http.StatusUnauthorized, request("GET", "site-history", "", nil).Code)
	assert.Equal(t, http.StatusForbidden, request("GET", "site-history", token, nil).Code)
	assert.Equal(t, http.StatusForbidden, request("GET", "records", adminToken, nil).Code)
	for _, credential := range []string{adminToken, rootToken} {
		response := request("GET", "site-history", credential, nil)
		require.Equal(t, http.StatusOK, response.Code)
		assert.Contains(t, response.Header().Get("Cache-Control"), "no-store")
		var payload struct {
			Data struct {
				Total int
				Items []map[string]any
			}
		}
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &payload))
		require.Equal(t, 1, payload.Data.Total)
		require.Len(t, payload.Data.Items, 1)
		row := payload.Data.Items[0]
		assert.Equal(t, user.Username, row["username"])
		assert.Equal(t, float64(user.Id), row["user_id"])
		assert.NotEmpty(t, row["prize_name"])
		assert.Contains(t, row, "quota_awarded")
		assert.NotContains(t, row, "request_key")
		assert.NotContains(t, row, "snapshot")
	}
	assert.Contains(t, awarded.Body.String(), `"success":true`)
	replay := request("POST", "draw", token, body)
	assert.Contains(t, replay.Body.String(), `"replay":true`)
	for _, response := range []*httptest.ResponseRecorder{
		request("GET", "dashboard", token, nil),
		awarded,
		replay,
		request("GET", "result/http-request-0001", token, nil),
	} {
		require.Equal(t, http.StatusOK, response.Code)
		var payload struct {
			Success bool `json:"success"`
			Data    struct {
				Rules struct {
					Version int              `json:"version"`
					Prizes  []map[string]any `json:"prizes"`
				} `json:"rules"`
				Prizes []map[string]any `json:"prizes"`
			} `json:"data"`
		}
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &payload))
		require.True(t, payload.Success)
		prizes := payload.Data.Prizes
		if payload.Data.Rules.Prizes != nil {
			assert.Equal(t, s.Version, payload.Data.Rules.Version)
			prizes = payload.Data.Rules.Prizes
		}
		require.Len(t, prizes, len(s.Prizes))
		for i, prize := range prizes {
			assert.NotContains(t, prize, "weight")
			assert.Equal(t, s.Prizes[i].ID, prize["id"])
			assert.Equal(t, s.Prizes[i].Name, prize["name"])
			assert.Equal(t, s.Prizes[i].Kind, prize["kind"])
			assert.Equal(t, float64(s.Prizes[i].Quota), prize["quota"])
			assert.Equal(t, s.Prizes[i].Color, prize["color"])
		}
	}
	var saved struct {
		Data policy.Result `json:"data"`
	}
	require.NoError(t, common.Unmarshal(awarded.Body.Bytes(), &saved))
	logs, total, err := model.GetUserLogs(user.Id, model.LogFilter{Type: model.LogTypeSystem}, 0, 10)
	require.NoError(t, err)
	require.EqualValues(t, 1, total)
	require.Len(t, logs, 1)
	assert.Equal(t, user.Username, logs[0].Username)
	assert.Zero(t, logs[0].Quota)
	award := logger.FormatQuota(saved.Data.Record.QuotaAwarded)
	assert.Equal(t, fmt.Sprintf("Lucky draw #%d, %s credited to wallet", saved.Data.Record.ID, award), logs[0].Content)
	var otherLogData struct {
		Parts []common.Message `json:"content_parts"`
	}
	require.NoError(t, common.UnmarshalJsonStr(logs[0].Other, &otherLogData))
	require.Len(t, otherLogData.Parts, 1)
	assert.Equal(t, "Lucky draw #{{draw_id}}, {{quota}} credited to wallet", otherLogData.Parts[0].Key)
	assert.EqualValues(t, saved.Data.Record.ID, otherLogData.Parts[0].Params["draw_id"])
	assert.Equal(t, award, otherLogData.Parts[0].Params["quota"])

	snapshotPath := fmt.Sprintf("records/%d", saved.Data.Record.ID)
	assert.NotEqual(t, http.StatusOK, request("GET", snapshotPath, token, nil).Code)
	var snapshotResponse struct {
		Data struct {
			Settings policy.Settings `json:"settings"`
		} `json:"data"`
	}
	snapshot := request("GET", snapshotPath, rootToken, nil)
	require.Equal(t, http.StatusOK, snapshot.Code)
	require.NoError(t, common.Unmarshal(snapshot.Body.Bytes(), &snapshotResponse))
	assert.Equal(t, s.Prizes, snapshotResponse.Data.Settings.Prizes, "administrator snapshots retain original prize weights")
	history := request("GET", "history", otherToken, nil)
	assert.Contains(t, history.Body.String(), `"total":0`)
	hidden := request("GET", fmt.Sprintf("history?user_id=%d", user.Id), otherToken, nil)
	assert.Contains(t, hidden.Body.String(), `"total":0`)
	absent := request("GET", "result/http-request-0001", otherToken, nil)
	assert.Contains(t, absent.Body.String(), `"data":null`)
	disabledWinners := request("GET", "winners", token, nil)
	assert.Contains(t, disabledWinners.Body.String(), `"data":[]`)
	invalid := request("POST", "draw", token, []byte(`{"request_key":"short","version":1}`))
	assert.Contains(t, invalid.Body.String(), `"success":false`)
	var a policy.Account
	require.NoError(t, db.First(&a, "user_id = ?", user.Id).Error)
	assert.EqualValues(t, 1, a.SpentChances)
	adjustPath := fmt.Sprintf("accounts/%d/chances", user.Id)
	adjustBody := []byte(`{"request_key":"http-adjustment01","delta":2,"reason":"verified correction"}`)
	assert.NotEqual(t, http.StatusOK, request("POST", adjustPath, token, adjustBody).Code)
	for range 2 {
		response := request("POST", adjustPath, rootToken, adjustBody)
		assert.Contains(t, response.Body.String(), `"success":true`)
		assert.Contains(t, response.Body.String(), `"remaining_chances":2`)
	}
	for _, invalid := range []string{
		`{"request_key":"http-adjustment01","delta":3,"reason":"verified correction"}`,
		`{"request_key":"http-invalid-key1","delta":1,"reason":""}`,
		`{"request_key":"http-remove-key01","delta":-3,"reason":"remove unused chances"}`,
	} {
		assert.Contains(t, request("POST", adjustPath, rootToken, []byte(invalid)).Body.String(), `"success":false`)
	}
	response := request("POST", fmt.Sprintf("accounts/%d", user.Id), rootToken, []byte(`{"state":"active","reason":"review complete"}`))
	assert.Contains(t, response.Body.String(), `"remaining_chances":2`)
}

func giveChances(t *testing.T, db *gorm.DB, userID int, count int64) {
	t.Helper()
	_, err := policy.AdjustChances(db, userID, 1, common.GetUUID(), count, "test correction")
	require.NoError(t, err)
}

func TestLuckyRechargeAccumulationSnapshotsAndRefunds(t *testing.T) {
	db := openLuckyDB(t, true)
	user := luckyUser(t, db, common.RoleCommonUser)
	s := luckySettings(t, db, payable)
	pay := func(trade, amount string) {
		t.Helper()
		require.NoError(t, payments.RecordPayment(db, user.Id, trade, "epay", ledger.Payment{Amount: amount, Currency: "CNY"}))
	}
	pay("part-20", "20")
	d, err := policy.Dashboard(db, user.Id, time.Now())
	require.NoError(t, err)
	assert.Equal(t, 0, d.RemainingAttempts)
	assert.Equal(t, "30", d.RemainingAmount)
	pay("part-30", "30")
	pay("part-30", "30")
	pay("batch-200", "200")
	d, err = policy.Dashboard(db, user.Id, time.Now())
	require.NoError(t, err)
	assert.Equal(t, 5, d.RemainingAttempts)
	// A new threshold only applies to future receipts, retaining partial units.
	s = luckySettings(t, db, func(s *policy.Settings) { s.ThresholdAmount = "100" })
	pay("new-rule", "50")
	d, err = policy.Dashboard(db, user.Id, time.Now())
	require.NoError(t, err)
	assert.Equal(t, 5, d.RemainingAttempts)
	assert.Equal(t, "50", d.RemainingAmount)
	require.NoError(t, payments.Refund(db, "epay", "batch-200", "150", "CNY"))
	require.NoError(t, payments.Refund(db, "epay", "batch-200", "150", "CNY"))
	d, err = policy.Dashboard(db, user.Id, time.Now())
	require.NoError(t, err)
	assert.Equal(t, 2, d.RemainingAttempts)
	_, err = policy.Draw(db, user.Id, "earned-first-draw01", s.Version, time.Now(), false)
	require.NoError(t, err)
	_, err = policy.Draw(db, user.Id, "earned-second-draw1", s.Version, time.Now(), false)
	require.NoError(t, err)
	require.NoError(t, payments.Refund(db, "epay", "batch-200", "200", "CNY"))
	d, err = policy.Dashboard(db, user.Id, time.Now())
	require.NoError(t, err)
	assert.Equal(t, "paused", d.Account.State)
	assert.Zero(t, d.RemainingAttempts)
	_, err = policy.UpdateAccount(db, user.Id, 1, "active", "review completed")
	assert.ErrorIs(t, err, policy.ErrAttempts)
	_, err = policy.AdjustChances(db, user.Id, 1, "refund-review-fix1", 1, "verified correction")
	require.NoError(t, err)
	_, err = policy.AdjustChances(db, user.Id, 1, "refund-review-fix1", 1, "verified correction")
	require.NoError(t, err)
	_, err = policy.UpdateAccount(db, user.Id, 1, "active", "review completed")
	require.NoError(t, err)
	d, err = policy.Dashboard(db, user.Id, time.Now())
	require.NoError(t, err)
	assert.Zero(t, d.RemainingAttempts)
	var records int64
	require.NoError(t, db.Model(&policy.Record{}).Count(&records).Error)
	assert.EqualValues(t, 2, records)
}

func TestLuckyDisabledHistoricalAndRefundFirstNeverBackfill(t *testing.T) {
	db := openLuckyDB(t, true)
	user := luckyUser(t, db, common.RoleCommonUser)
	require.NoError(t, payments.RecordPayment(db, user.Id, "disabled", "epay", ledger.Payment{Amount: "100", Currency: "CNY"}))
	luckySettings(t, db, payable)
	require.NoError(t, payments.RecordPayment(db, user.Id, "disabled", "epay", ledger.Payment{Amount: "100", Currency: "CNY"}))
	require.NoError(t, payments.RecordPayment(db, user.Id, "historical", "epay", ledger.Payment{Amount: "100", Currency: "CNY", PaidAt: 1}))
	require.NoError(t, payments.Refund(db, "epay", "refund-first", "50", "CNY"))
	require.NoError(t, payments.RecordPayment(db, user.Id, "refund-first", "epay", ledger.Payment{Amount: "100", Currency: "CNY"}))
	require.NoError(t, payments.RecordSubscriptionPayment(db, user.Id, "subscription-excluded", "stripe", ledger.Payment{Amount: "100", Currency: "CNY"}))
	luckySettings(t, db, func(s *policy.Settings) { s.IncludeSubscriptions = true })
	d, err := policy.Dashboard(db, user.Id, time.Now())
	require.NoError(t, err)
	assert.Equal(t, 1, d.RemainingAttempts)
	require.NoError(t, payments.RecordSubscriptionPayment(db, user.Id, "subscription-included", "stripe", ledger.Payment{Amount: "100", Currency: "CNY"}))
	d, err = policy.Dashboard(db, user.Id, time.Now())
	require.NoError(t, err)
	assert.Equal(t, 3, d.RemainingAttempts)
}

func TestLuckySoldRedemptionUsesSaleAmountAndRollsBackTogether(t *testing.T) {
	db := openLuckyDB(t, true)
	require.NoError(t, db.AutoMigrate(&model.Redemption{}))
	user := luckyUser(t, db, common.RoleCommonUser)
	luckySettings(t, db, payable)
	model.CheckinRedemptionPaymentHook = payments.RecordRedemptionPayment
	for _, tc := range []struct {
		code, kind, amount string
		wallet             int
		chances            int
	}{
		{"sold-code-001", "sale", "50", 500000, 1},
		{"gift-code-001", "gift", "", 500000, 1},
	} {
		code := model.Redemption{Key: tc.code, Name: "test", Status: common.RedemptionCodeStatusEnabled, Quota: tc.wallet, CodeType: tc.kind, RechargeAmount: tc.amount, RechargeCurrency: "CNY"}
		require.NoError(t, db.Create(&code).Error)
		_, err := model.Redeem(tc.code, user.Id)
		require.NoError(t, err)
		_, err = model.Redeem(tc.code, user.Id)
		require.Error(t, err)
		d, err := policy.Dashboard(db, user.Id, time.Now())
		require.NoError(t, err)
		assert.Equal(t, tc.chances, d.RemainingAttempts)
	}
	// The earning mutation is part of the host transaction, never best effort.
	err := db.Transaction(func(tx *gorm.DB) error {
		require.NoError(t, payments.RecordPayment(tx, user.Id, "rollback", "epay", ledger.Payment{Amount: "200", Currency: "CNY"}))
		return fmt.Errorf("host wallet update failed")
	})
	require.Error(t, err)
	d, err := policy.Dashboard(db, user.Id, time.Now())
	require.NoError(t, err)
	assert.Equal(t, 1, d.RemainingAttempts)
}

func TestLuckyExactFractionAndPaymentCurrencySnapshot(t *testing.T) {
	db := openLuckyDB(t, true)
	user := luckyUser(t, db, common.RoleCommonUser)
	luckySettings(t, db, func(s *policy.Settings) { payable(s); s.ThresholdAmount = "3" })
	for _, trade := range []string{"third-one", "third-two", "third-three"} {
		require.NoError(t, payments.RecordPayment(db, user.Id, trade, "epay", ledger.Payment{Amount: "1", Currency: "CNY"}))
	}
	d, err := policy.Dashboard(db, user.Id, time.Now())
	require.NoError(t, err)
	assert.Equal(t, 1, d.RemainingAttempts, "three exact thirds earn one chance")
	assert.Equal(t, "0", d.QualifiedAmount)
	luckySettings(t, db, func(s *policy.Settings) { s.ThresholdAmount = "50" })
	shared, err := payments.GetSettings(db)
	require.NoError(t, err)
	shared.CNYPerUSD = "10"
	_, err = payments.UpdateSettings(db, shared, 1)
	require.NoError(t, err)
	require.NoError(t, payments.RecordPayment(db, user.Id, "usd-snapshot", "stripe", ledger.Payment{Amount: "5", Currency: "USD"}))
	shared, err = payments.GetSettings(db)
	require.NoError(t, err)
	shared.CNYPerUSD = "20"
	_, err = payments.UpdateSettings(db, shared, 1)
	require.NoError(t, err)
	require.NoError(t, payments.Refund(db, "stripe", "usd-snapshot", "2.5", "USD"))
	d, err = policy.Dashboard(db, user.Id, time.Now())
	require.NoError(t, err)
	assert.Equal(t, 1, d.RemainingAttempts)
	assert.Equal(t, "25", d.QualifiedAmount, "refund uses the original 10 CNY/USD snapshot")
	assert.Equal(t, "25", d.RemainingAmount)
}

func TestLuckyReleasedDailySchemaUpgradePreservesHistory(t *testing.T) {
	db := openLuckyDB(t, false)
	user := luckyUser(t, db, common.RoleCommonUser)
	require.NoError(t, payments.RecordPayment(db, user.Id, "old-paid-order", "epay", ledger.Payment{Amount: "200", Currency: "CNY"}))
	require.NoError(t, db.AutoMigrate(&policy.Settings{}, &policy.Account{}, &policy.Record{}, &policy.Stock{}, &policy.Pool{}, &policy.Audit{}))
	old, err := policy.DefaultSettings()
	require.NoError(t, err)
	old.SchemeVersion, old.Enabled, old.DailyAttempts, old.Version = 0, true, 1, 4
	old.Prizes[0].Kind, old.Prizes[0].Quota, old.Prizes[0].Name = "none", 0, "No reward"
	encoded, err := common.Marshal(old.Prizes)
	require.NoError(t, err)
	old.PrizeJSON = string(encoded)
	require.NoError(t, db.Create(&old).Error)
	require.NoError(t, db.Create(&policy.Account{UserID: user.Id, State: "active", Attempts: 1, NextResetAt: time.Now().Add(time.Hour).Unix(), TotalDraws: 7, TotalQuota: 500}).Error)
	snapshot, err := common.Marshal(old)
	require.NoError(t, err)
	record := policy.Record{UserID: user.Id, RequestKey: "released-record01", PrizeID: old.Prizes[0].ID, PrizeName: "No reward", CreatedAt: 1, SettingsVersion: 4, Snapshot: string(snapshot)}
	require.NoError(t, db.Create(&record).Error)
	require.NoError(t, db.Create(&policy.Stock{PrizeID: old.Prizes[0].ID, Awarded: 7}).Error)
	require.NoError(t, db.Create(&policy.Pool{ID: 1, TotalDraws: 7, TotalQuota: 500}).Error)
	// These are precisely the columns added to the released daily-draw schema.
	for _, column := range []string{"scheme_version", "cutover_payment_id", "cutover_at"} {
		require.NoError(t, db.Migrator().DropColumn(&policy.Settings{}, column))
	}
	for _, column := range []string{"earned_units", "manual_chances", "spent_chances"} {
		require.NoError(t, db.Migrator().DropColumn(&policy.Account{}, column))
	}
	for range 2 {
		require.NoError(t, luckydraw.Migrate(db))
	}
	s, err := policy.GetSettings(db)
	require.NoError(t, err)
	assert.False(t, s.Enabled)
	assert.Equal(t, 5, s.Version, "the one-time upgrade does not repeat on restart")
	assert.Equal(t, "50", s.ThresholdAmount)
	assert.Zero(t, s.DailyAttempts)
	for _, prize := range s.Prizes {
		assert.Equal(t, "credit", prize.Kind)
		assert.Positive(t, prize.Quota)
	}
	restored, err := policy.ResultFor(db, user.Id, record.RequestKey)
	require.NoError(t, err)
	require.NotNil(t, restored)
	assert.Equal(t, record, restored.Record)
	assert.Equal(t, old.Prizes, restored.Prizes)
	assert.Error(t, db.Create(&policy.Record{UserID: user.Id, RequestKey: record.RequestKey}).Error, "history uniqueness is preserved")
	s = luckySettings(t, db, payable)
	require.NoError(t, payments.RecordPayment(db, user.Id, "old-paid-order", "epay", ledger.Payment{Amount: "200", Currency: "CNY"}))
	d, err := policy.Dashboard(db, user.Id, time.Now())
	require.NoError(t, err)
	assert.Zero(t, d.RemainingAttempts, "old daily attempts and re-delivered old receipts do not grant chances")
	assert.EqualValues(t, 7, d.Account.TotalDraws)
	assert.Equal(t, 500, d.Account.TotalQuota)
	require.NoError(t, payments.RecordPayment(db, user.Id, "post-upgrade-order", "epay", ledger.Payment{Amount: "50", Currency: "CNY"}))
	_, err = policy.Draw(db, user.Id, "post-upgrade-draw1", s.Version, time.Now(), false)
	require.NoError(t, err)
	for range 2 {
		require.NoError(t, luckydraw.Migrate(db))
	}
	d, err = policy.Dashboard(db, user.Id, time.Now())
	require.NoError(t, err)
	assert.EqualValues(t, 8, d.Account.TotalDraws)
	assert.Zero(t, d.RemainingAttempts)
}
