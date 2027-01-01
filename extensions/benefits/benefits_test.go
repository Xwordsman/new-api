package benefits

import (
	"bytes"
	"context"
	"encoding/base64"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/benefits/policy"
	"github.com/QuantumNous/new-api/extensions/referral/ledger"
	"github.com/QuantumNous/new-api/extensions/registrationrisk/guard"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestBenefits(t *testing.T) {
	require.NoError(t, i18n.Init())
	ratio_setting.InitRatioSettings()
	service.EnablePromotionalFunding()
	for _, engine := range []common.DatabaseType{common.DatabaseTypeSQLite, common.DatabaseTypeMySQL, common.DatabaseTypePostgreSQL} {
		t.Run(string(engine), func(t *testing.T) {
			var driver gorm.Dialector = sqlite.Open(t.TempDir() + "/benefits.db")
			if engine != common.DatabaseTypeSQLite {
				dsn := os.Getenv("BENEFITS_TEST_" + strings.ToUpper(string(engine)) + "_DSN")
				if dsn == "" {
					t.Skip("dedicated test database not configured")
				}
				require.Contains(t, dsn, "/benefits_test_")
				if engine == common.DatabaseTypeMySQL {
					driver = mysql.Open(dsn)
				} else {
					driver = postgres.Open(dsn)
				}
			}
			db, err := gorm.Open(driver, &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
			oldDB, oldLog := model.DB, model.LOG_DB
			mainType, logType := common.MainDatabaseType(), common.LogDatabaseType()
			master, redis, secret, signup := common.IsMasterNode, common.RedisEnabled, common.SessionSecret, common.QuotaForNewUser
			manual, registration := model.ManualTrialSignup, model.ReferralRegistrationHook
			t.Cleanup(func() {
				model.DB, model.LOG_DB = oldDB, oldLog
				common.SetDatabaseTypes(mainType, logType)
				common.IsMasterNode, common.RedisEnabled, common.SessionSecret, common.QuotaForNewUser = master, redis, secret, signup
				model.ManualTrialSignup, model.ReferralRegistrationHook = manual, registration
			})
			common.SetMainDatabaseType(engine)
			common.IsMasterNode, common.RedisEnabled, common.SessionSecret, common.QuotaForNewUser = false, false, common.GetRandomString(64), 100
			t.Setenv("LOG_SQL_DSN", "")
			require.NoError(t, db.AutoMigrate(&model.User{}, &model.Option{}, &model.Token{}, &model.AuditLog{},
				&model.UserSession{}, &model.UserAccessToken{}, &model.Log{}, &model.Channel{}))
			require.NoError(t, ledger.Migrate(db))
			require.NoError(t, guard.Migrate(db))
			require.NoError(t, Migrate(db))
			tx := db.Begin()
			require.NoError(t, tx.Error)
			t.Cleanup(func() { require.NoError(t, tx.Rollback().Error) })
			model.DB = tx
			require.NoError(t, model.InitLogDB())
			Initialize()
			exerciseBenefits(t, tx)
		})
	}
}

func exerciseBenefits(t *testing.T, db *gorm.DB) {
	now := time.Now().Unix()
	c, err := policy.Read(db, now, true)
	require.NoError(t, err)
	require.False(t, c.Enabled)
	owner := model.User{Username: "benefit-owner", AffCode: "benefit-a", Group: "default", Status: common.UserStatusEnabled, Role: common.RoleCommonUser, AuthVersion: 1}
	require.NoError(t, db.Create(&owner).Error)
	require.Error(t, policy.Claim(db, owner.Id, "daily", 0, now))
	c.Enabled = true
	c.Budget = c.Amount
	c.RPM = 2
	c.InviteBudget = c.Rules["invite"].Cap
	for _, kind := range []string{"payment", "spend"} {
		r := c.Rules[kind]
		r.Enabled = true
		c.Rules[kind] = r
	}
	c.QQLink = "https://qq.com.invalid/invite"
	require.ErrorIs(t, policy.Save(db, c.Settings, owner.Id, now), policy.ErrInvalid)
	c.QQLink = "https://qm.qq.com/q/test"
	c.QR = "data:image/png;base64,AAAA"
	require.ErrorIs(t, policy.Save(db, c.Settings, owner.Id, now), policy.ErrInvalid)
	var buf bytes.Buffer
	require.NoError(t, png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 4, 4))))
	c.QR = "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())
	require.NoError(t, policy.Save(db, c.Settings, owner.Id, now))
	require.ErrorIs(t, policy.Save(db, c.Settings, owner.Id, now), policy.ErrConflict)
	saved, err := policy.Read(db, now, true)
	require.NoError(t, err)
	assert.Equal(t, c.QR, saved.QR)
	c = saved
	register := func(name, ip string, inviter int, verified bool) model.User {
		user := model.User{Username: name, Email: name + "@example.com", Group: "default", Role: common.RoleCommonUser, Status: common.UserStatusEnabled}
		decision, err := guard.Evaluate(db, guard.Input{Stage: "register", Source: "OAuth", Email: user.Email, IP: ip, InviterID: inviter, VerifiedEmail: verified}, time.Now())
		require.NoError(t, err)
		require.NoError(t, user.InsertWithTx(guard.WithDecision(ledger.WithSignupContext(db, ip, "test"), decision), inviter))
		require.Zero(t, user.Quota)
		return user
	}
	friend := register("ben-friend", "192.0.2.1", owner.Id, true)
	other := register("ben-other", "203.0.113.2", 0, false)
	now = time.Now().Unix()
	var grants int64
	require.NoError(t, db.Model(&guard.Grant{}).Count(&grants).Error)
	assert.Zero(t, grants)
	require.Error(t, policy.Claim(db, owner.Id, "trial", 0, now))
	require.Error(t, policy.Claim(db, other.Id, "trial", 0, now))
	require.NoError(t, policy.Claim(db, friend.Id, "trial", 0, now))
	require.Error(t, policy.Claim(db, friend.Id, "trial", 0, now))
	require.NoError(t, db.Model(&other).Update("email", "verified@example.com").Error)
	require.ErrorIs(t, policy.Claim(db, other.Id, "trial", 0, now), policy.ErrLimit)
	require.NoError(t, policy.Review(db, friend.Id, now))
	var member policy.Member
	require.NoError(t, db.First(&member, friend.Id).Error)
	assert.Greater(t, member.NextReview, now+300)
	var tickets []policy.Ticket
	require.NoError(t, db.Find(&tickets).Error)
	require.Empty(t, tickets)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	info := &relaycommon.RelayInfo{UserId: friend.Id, RequestId: "trial-call", IsPlayground: true, OriginModelName: c.Models[0]}
	info.UserSetting.BillingPreference = "wallet_only"
	require.Nil(t, service.PreConsumeBilling(ctx, 0, info))
	require.NoError(t, service.SettleBilling(ctx, info, 80))
	var grant guard.Grant
	require.NoError(t, db.First(&grant, friend.Id).Error)
	assert.Equal(t, grant.Total-80, grant.Remaining)
	require.NoError(t, policy.Ordinary(db, "trial-call", friend.Id, 80, 80, now))
	require.NoError(t, db.First(&member, friend.Id).Error)
	assert.Zero(t, member.Paid)
	assert.Positive(t, member.FirstUse)
	assert.LessOrEqual(t, member.NextReview, time.Now().Unix())
	require.NoError(t, maintain(db, now))
	require.NoError(t, policy.Review(db, friend.Id, now))
	require.NoError(t, db.Find(&tickets).Error)
	require.Len(t, tickets, 1)
	invite := tickets[0]
	assert.Equal(t, "invite", invite.Kind)
	assert.Equal(t, owner.Id, invite.Owner)
	require.Error(t, policy.Claim(db, other.Id, "claim", invite.ID, now))
	require.Error(t, policy.Claim(db, owner.Id, "activate", invite.ID, now))
	require.NoError(t, policy.Claim(db, owner.Id, "daily", 0, now))
	require.Error(t, policy.Claim(db, owner.Id, "daily", 0, now))
	var daily policy.Ticket
	require.NoError(t, db.Where("kind = ?", "daily").Take(&daily).Error)
	assert.False(t, policy.Permitted(db, owner.Id, daily.Route))
	require.NoError(t, policy.Claim(db, owner.Id, "activate", daily.ID, now))
	require.Error(t, policy.Claim(db, owner.Id, "activate", daily.ID, now))
	assert.True(t, policy.Permitted(db, owner.Id, daily.Route))
	require.NoError(t, db.First(&daily, daily.ID).Error)
	exerciseAccess(t, db, owner, daily)
	c.Issuing = false
	c.QR = ""
	c.Rules["invite"] = policy.Rule{Enabled: true, Hours: 6, Ratio: 0.01, Cap: 5}
	require.NoError(t, policy.Save(db, c.Settings, owner.Id, now))
	c.Version++
	require.NoError(t, policy.Claim(db, owner.Id, "claim", invite.ID, now))
	require.Error(t, policy.Claim(db, owner.Id, "claim", invite.ID, now))
	require.NoError(t, policy.Claim(db, owner.Id, "activate", invite.ID, now))
	require.Error(t, policy.Claim(db, friend.Id, "daily", 0, now))
	c.Paused = true
	require.NoError(t, policy.Save(db, c.Settings, owner.Id, now+1))
	c.Version++
	_, err = policy.Active(db, owner.Id, now+5)
	require.Error(t, err)
	c.Paused, c.Issuing = false, true
	require.NoError(t, policy.Save(db, c.Settings, owner.Id, now+7201))
	c.Version++
	active, err := policy.Active(db, owner.Id, now+7202)
	require.NoError(t, err)
	assert.Equal(t, daily.ID, active.ID)
	request := policy.Request{Ticket: active}
	require.Error(t, request.Reserve(db, "denied", "other-model", 1, now+7202))
	require.ErrorIs(t, request.Reserve(db, "denied", c.Models[0], daily.LimitQuota+1, now+7202), policy.ErrLimit)
	require.NoError(t, request.Reserve(db, "first", c.Models[0], 1, now+7202))
	second := policy.Request{Ticket: active}
	require.ErrorIs(t, second.Reserve(db, "second", c.Models[0], 1, now+7202), policy.ErrLimit)
	require.NoError(t, request.Finish(db, 0, 0, true, now+7202))
	require.NoError(t, second.Reserve(db, "second", c.Models[0], daily.LimitQuota, now+7203))
	failed, cancel := context.WithCancel(context.Background())
	cancel()
	require.Error(t, second.Finish(db.WithContext(failed), daily.LimitQuota, 2500, false, now+7204))
	require.NoError(t, second.Finish(db, 0, 0, true, now+7204))
	require.NoError(t, second.Finish(db, daily.LimitQuota, 2500, false, now+7205))
	active, err = policy.Active(db, owner.Id, now+7205)
	require.NoError(t, err)
	assert.Equal(t, invite.ID, active.ID)
	assert.Equal(t, 0.001, active.Ratio)
	assert.Equal(t, int64(10800), active.Ends-active.Starts)
	third := policy.Request{Ticket: active}
	require.ErrorIs(t, third.Reserve(db, "third", c.Models[0], 1, now+7205), policy.ErrLimit)
	_, err = policy.Active(db, owner.Id, now+7204+10800)
	require.Error(t, err)
	first := ledger.Reward{UserID: friend.Id, InviterID: owner.Id, TradeNo: "first", PaidAt: now + 1, AvailableAt: now + 8000, Amount: "10", Currency: "CNY", PaidQuota: 5000000, State: "pending"}
	require.NoError(t, db.Create(&first).Error)
	require.NoError(t, policy.Ordinary(db, "paid", friend.Id, 2500000, 2500000, now+7205))
	require.NoError(t, policy.Review(db, friend.Id, now+7205))
	require.NoError(t, db.Find(&tickets).Error)
	require.Len(t, tickets, 3)
	require.NoError(t, policy.Review(db, friend.Id, now+8000))
	var bonus policy.Ticket
	require.NoError(t, db.Where("kind = ?", "payment").Take(&bonus).Error)
	require.NoError(t, policy.Claim(db, owner.Id, "claim", bonus.ID, now+8000))
	require.NoError(t, policy.Claim(db, owner.Id, "activate", bonus.ID, now+8000))
	var spend policy.Ticket
	require.NoError(t, db.Where("kind = ?", "spend").Take(&spend).Error)
	require.NoError(t, policy.Claim(db, owner.Id, "claim", spend.ID, now+8000))
	require.NoError(t, policy.Claim(db, owner.Id, "activate", spend.ID, now+8000))
	require.NoError(t, db.Model(&first).Update("refunded_quota", 100).Error)
	require.NoError(t, maintain(db, now+8001))
	require.NoError(t, db.First(&bonus, bonus.ID).Error)
	assert.Equal(t, "revoked", bonus.State)
	active, err = policy.Active(db, owner.Id, now+7204+10800)
	require.NoError(t, err)
	assert.Equal(t, spend.ID, active.ID)
	assert.Equal(t, int64(spend.Hours)*3600, active.Ends-active.Starts)
	exerciseBilling(t, db, friend, grant)
	exerciseAdmin(t, db)
	require.NoError(t, maintain(db, now+10*86400))
	data, err := policy.Dashboard(db, owner.Id, now+10*86400)
	require.NoError(t, err)
	assert.Empty(t, data["tickets"])
	data, err = policy.Dashboard(db, friend.Id, now+10*86400)
	require.NoError(t, err)
	assert.Equal(t, "expired", data["trialState"])
}

func exerciseAdmin(t *testing.T, db *gorm.DB) {
	root := model.User{Username: "benefit-admin", AffCode: "benefit-b", Group: "default", Status: common.UserStatusEnabled, Role: common.RoleRootUser, AuthVersion: 1}
	require.NoError(t, db.Create(&root).Error)
	bundle, err := service.CreateLoginSession(root.Id, "password", "127.0.0.1", "benefits")
	require.NoError(t, err)
	router := gin.New()
	RegisterRoutes(router.Group("/api"))
	request := func(method string, body []byte) []byte {
		req := httptest.NewRequest(method, "/api/extensions/benefits/settings", bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+bundle.AccessToken)
		req.Header.Set("Origin", "http://example.com")
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, http.StatusOK, rec.Code)
		return rec.Body.Bytes()
	}
	var response struct {
		Success bool
		Data    struct {
			Settings policy.Settings
			Stats    struct{ Invited, Qualified int }
		}
	}
	require.NoError(t, common.Unmarshal(request("GET", nil), &response))
	require.True(t, response.Success)
	assert.Equal(t, 1, response.Data.Stats.Invited)
	assert.Equal(t, 1, response.Data.Stats.Qualified)
	s := response.Data.Settings
	s.QQName, s.QQNumber, s.QQLink = "Test community", "1234567", "https://qm.qq.com/q/changed"
	body, err := common.Marshal(s)
	require.NoError(t, err)
	assert.Contains(t, string(request("PUT", body)), `"success":true`)
	require.NoError(t, common.Unmarshal(request("GET", nil), &response))
	assert.Equal(t, s.QQLink, response.Data.Settings.QQLink)
	assert.Equal(t, s.QQNumber, response.Data.Settings.QQNumber)
	assert.Equal(t, s.QQName, response.Data.Settings.QQName)
}

func exerciseBilling(t *testing.T, db *gorm.DB, friend model.User, grant guard.Grant) {
	now := time.Now().Unix()
	require.NoError(t, policy.Claim(db, friend.Id, "daily", 0, now))
	var daily policy.Ticket
	require.NoError(t, db.Where("owner = ? AND kind = ?", friend.Id, "daily").Take(&daily).Error)
	require.NoError(t, policy.Claim(db, friend.Id, "activate", daily.ID, now))
	active, err := policy.Active(db, friend.Id, now)
	require.NoError(t, err)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	ctx.Set(policy.ContextKey, &policy.Request{Ticket: active})
	info := &relaycommon.RelayInfo{UserId: friend.Id, RequestId: "coupon-call", IsPlayground: true, UsingGroup: active.Pool,
		OriginModelName: "gpt-5-mini", ChannelMeta: &relaycommon.ChannelMeta{}, StartTime: time.Now(), FirstResponseTime: time.Now()}
	info.UserSetting.BillingPreference = "wallet_only"
	require.Nil(t, relay.PrepareRequestBilling(ctx, info))
	require.Equal(t, 0.001, info.PriceData.GroupRatioInfo.GroupRatio)
	service.PostTextConsumeQuota(ctx, info, &dto.Usage{PromptTokens: 16000, TotalTokens: 16000}, nil)
	var usage policy.Usage
	require.NoError(t, db.Where("request_id = ?", info.RequestId).Take(&usage).Error)
	assert.Equal(t, "settled", usage.State)
	assert.Equal(t, 2000, usage.Original)
	assert.Equal(t, 2, usage.Charged)
	assert.Zero(t, info.PromotionalWalletConsumed)
	wallet, err := model.GetUserQuota(friend.Id, true)
	require.NoError(t, err)
	assert.Zero(t, wallet)
	require.NoError(t, db.First(&grant, friend.Id).Error)
	assert.Equal(t, grant.Total-82, grant.Remaining)
	require.NoError(t, db.First(&daily, daily.ID).Error)
	assert.Equal(t, int64(2000), daily.Used)
}

func exerciseAccess(t *testing.T, db *gorm.DB, owner model.User, ticket policy.Ticket) {
	bundle, err := service.CreateLoginSession(owner.Id, "password", "127.0.0.1", "benefits")
	require.NoError(t, err)
	key := common.GetRandomString(48)
	token := model.Token{UserId: owner.Id, Key: key, Name: "coupon", Group: ticket.Route, Status: common.TokenStatusEnabled, UnlimitedQuota: true, ExpiredTime: -1}
	require.NoError(t, db.Create(&token).Error)
	router := gin.New()
	RegisterRoutes(router.Group("/api"))
	router.POST("/v1/chat/completions", middleware.TokenAuth(), func(ctx *gin.Context) {
		info := &relaycommon.RelayInfo{}
		ratio := helper.HandleGroupRatio(ctx, info)
		assert.Equal(t, ticket.Ratio, ratio.GroupRatio)
		assert.Equal(t, ticket.Pool, info.TokenGroup)
		ctx.Status(http.StatusNoContent)
	})
	router.POST("/v1/images/generations", middleware.TokenAuth(), func(ctx *gin.Context) { ctx.Status(http.StatusNoContent) })
	request := func(method, path, credential, origin string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(`{"action":"daily"}`))
		req.Header.Set("Content-Type", "application/json")
		if credential != "" {
			req.Header.Set("Authorization", "Bearer "+credential)
		}
		req.Header.Set("Origin", origin)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}
	const base = "/api/extensions/benefits/"
	assert.Equal(t, 401, request("GET", base+"me", "", "").Code)
	assert.Equal(t, 403, request("GET", base+"settings", bundle.AccessToken, "").Code)
	assert.Equal(t, 403, request("POST", base+"claim", bundle.AccessToken, "https://unrelated.invalid").Code)
	public := request("GET", base+"public", "", "")
	assert.Contains(t, public.Body.String(), `"trialFull":true`)
	assert.NotContains(t, public.Body.String(), `"pool":"default"`)
	assert.Equal(t, 403, request("POST", "/v1/images/generations", "sk-"+key, "").Code)
	const path = "/v1/chat/completions"
	assert.Equal(t, 204, request("POST", path, "sk-"+key, "").Code)
	assert.Equal(t, 403, request("POST", path, "sk-"+key+"-1", "").Code)
	require.NoError(t, db.Model(&ticket).Update("ends", time.Now().Unix()).Error)
	assert.Equal(t, 403, request("POST", path, "sk-"+key, "").Code)
	require.NoError(t, db.Model(&ticket).Update("ends", ticket.Starts+3600).Error)
}
