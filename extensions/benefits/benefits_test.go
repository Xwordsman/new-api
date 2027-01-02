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
	"strconv"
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
			versionQuery := "SELECT version()"
			if engine == common.DatabaseTypeSQLite {
				versionQuery = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
			t.Logf("%s %s", engine, version)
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
				&model.UserSession{}, &model.UserAccessToken{}, &model.Log{}, &model.Channel{}, &model.Ability{}))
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
	assert.Empty(t, c.Group)
	legacy := struct {
		policy.Settings
		Pool   string   `json:"pool"`
		Models []string `json:"models"`
	}{policy.Defaults(), "default", []string{"old-model"}}
	legacy.Group, legacy.Enabled = "invite-trial", true
	legacy.FirstInviteHours, legacy.SecondInviteHours = 0, 0
	legacy.Rules["invite"] = policy.Rule{Enabled: true, Hours: 1, Ratio: 0.01, Cap: 8}
	require.NoError(t, db.Model(&policy.Config{ID: 1}).Update("data", common.GetJsonString(legacy)).Error)
	old, err := policy.Read(db, now, true)
	require.NoError(t, err)
	assert.Empty(t, old.Group)
	assert.Equal(t, 1, old.FirstInviteHours)
	assert.Equal(t, 1, old.SecondInviteHours)
	assert.Equal(t, 0.01, old.Rules["invite"].Ratio)
	assert.Contains(t, service.GetUserUsableGroups("default"), "default")
	require.NoError(t, db.Model(&policy.Config{ID: 1}).Update("data", common.GetJsonString(policy.Defaults())).Error)
	require.NoError(t, db.Create(&[]model.Ability{
		{Group: "vip", Model: "gpt-5-mini", ChannelId: 1, Enabled: true},
		{Group: "vip", Model: "gpt-5-mini", ChannelId: 2, Enabled: true},
		{Group: "vip", Model: "disabled", ChannelId: 1},
		{Group: "default", Model: "ordinary", ChannelId: 1, Enabled: true},
	}).Error)
	owner := model.User{Username: "benefit-owner", AffCode: "benefit-a", Group: "default", Status: common.UserStatusEnabled, Role: common.RoleCommonUser, AuthVersion: 1}
	require.NoError(t, db.Create(&owner).Error)
	require.Error(t, policy.Claim(db, owner.Id, "daily", 0, now))
	c.Enabled = true
	for _, group := range []string{"", "auto", "benefits:vip", "missing", "svip"} {
		c.Group = group
		require.ErrorIs(t, policy.Save(db, c.Settings, owner.Id, now), policy.ErrInvalid, group)
	}
	c.Group = "vip"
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
	assert.NotContains(t, service.GetUserUsableGroups("vip"), "vip")
	assert.Equal(t, []string{"default"}, service.FilterUserTokenAutoGroups("default", []string{"vip", "default"}))
	assert.False(t, policy.Permitted(db, owner.Id, "vip"))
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
	info := &relaycommon.RelayInfo{UserId: friend.Id, RequestId: "trial-call", IsPlayground: true, OriginModelName: "gpt-5-mini"}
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
	assert.Equal(t, 1, invite.Hours)
	require.Error(t, policy.Claim(db, other.Id, "claim", invite.ID, now))
	require.Error(t, policy.Claim(db, owner.Id, "activate", invite.ID, now))
	require.NoError(t, policy.Claim(db, owner.Id, "daily", 0, now))
	require.Error(t, policy.Claim(db, owner.Id, "daily", 0, now))
	var daily policy.Ticket
	require.NoError(t, db.Where("kind = ?", "daily").Take(&daily).Error)
	assert.False(t, policy.Permitted(db, owner.Id, policy.Prefix+c.Group))
	require.NoError(t, db.Model(&model.Ability{}).Where("model = ?", "gpt-5-mini").Update("enabled", false).Error)
	require.ErrorIs(t, policy.Claim(db, owner.Id, "activate", daily.ID, now), policy.ErrUnavailable)
	empty, err := policy.Dashboard(db, owner.Id, now)
	require.NoError(t, err)
	require.Len(t, empty["todayInvites"], 1)
	assert.Equal(t, false, empty["newcomer"])
	assert.Equal(t, false, empty["canClaim"])
	assert.Zero(t, empty["historyCount"])
	// Before maintenance, only the claimed daily coupon belongs in history.
	past, err := policy.History(db, owner.Id, now+10*86400, true, 0)
	require.NoError(t, err)
	require.Len(t, past, 1)
	assert.Equal(t, daily.ID, past[0].ID)
	assert.Equal(t, "expired", past[0].State)
	assert.Equal(t, daily.ClaimedAt, past[0].ClaimedAt)
	claims, err := policy.Claims(db, policy.ReportFilter{Page: 1, Size: 10}, now+10*86400)
	require.NoError(t, err)
	require.Len(t, claims.Items, 1)
	assert.Equal(t, daily.ID, claims.Items[0].ID)
	assert.Equal(t, "expired", claims.Items[0].State)
	for _, ticket := range empty["tickets"].([]policy.Ticket) {
		assert.Equal(t, "benefits:vip", ticket.Route)
		assert.Equal(t, []string{}, ticket.Models)
	}
	require.NoError(t, db.Model(&model.Ability{}).Where("model = ?", "gpt-5-mini").Update("enabled", true).Error)
	require.NoError(t, policy.Claim(db, owner.Id, "activate", daily.ID, now))
	require.Error(t, policy.Claim(db, owner.Id, "activate", daily.ID, now))
	daily, err = policy.Active(db, owner.Id, now)
	require.NoError(t, err)
	assert.Equal(t, "benefits:vip", daily.Route)
	assert.Equal(t, []string{"gpt-5-mini"}, daily.Models)
	assert.True(t, policy.Permitted(db, owner.Id, daily.Route))
	assert.False(t, policy.Permitted(db, owner.Id, "vip"))
	exerciseAccess(t, db, owner, daily)
	require.NoError(t, db.Model(&model.Ability{}).Where(map[string]any{"group": "vip", "model": "gpt-5-mini"}).Update("enabled", false).Error)
	require.NoError(t, db.Create(&model.Ability{Group: "vip", Model: "new-model", ChannelId: 3, Enabled: true}).Error)
	stale := policy.Request{Ticket: daily}
	require.ErrorIs(t, stale.Reserve(db, "removed-model", "gpt-5-mini", 1, now), policy.ErrUnavailable)
	updated, err := policy.Active(db, owner.Id, now)
	require.NoError(t, err)
	assert.Equal(t, []string{"new-model"}, updated.Models)
	view, err := policy.Dashboard(db, owner.Id, now)
	require.NoError(t, err)
	for _, ticket := range view["tickets"].([]policy.Ticket) {
		assert.Equal(t, updated.Models, ticket.Models)
	}
	require.NoError(t, db.Model(&model.Ability{}).Where("model = ?", "gpt-5-mini").Update("enabled", true).Error)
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
	claims, err = policy.Claims(db, policy.ReportFilter{Page: 1, Size: 1}, now+24*3600)
	require.NoError(t, err)
	assert.Equal(t, int64(2), claims.Total)
	assert.Equal(t, int64(1), claims.Users)
	assert.Equal(t, int64(2), claims.Activated)
	assert.Zero(t, claims.Consumed)
	require.Len(t, claims.Items, 1)
	assert.Equal(t, daily.ID, claims.Items[0].ID)
	assert.Equal(t, "active", claims.Items[0].State)
	claims, err = policy.Claims(db, policy.ReportFilter{Page: 1, Size: 10, State: "queued", Kind: "invite", User: owner.Username}, now+24*3600)
	require.NoError(t, err)
	require.Len(t, claims.Items, 1)
	assert.Equal(t, invite.ID, claims.Items[0].ID)
	assert.Equal(t, friend.Id, claims.Items[0].Friend)
	assert.Equal(t, owner.Username, claims.Items[0].Username)
	assert.Equal(t, "queued", claims.Items[0].State)
	assert.NotContains(t, service.GetUserUsableGroups("vip"), "vip")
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
	require.ErrorIs(t, request.Reserve(db, "denied", "new-model", daily.LimitQuota+1, now+7202), policy.ErrLimit)
	require.NoError(t, request.Reserve(db, "first", "new-model", 1, now+7202))
	second := policy.Request{Ticket: active}
	require.ErrorIs(t, second.Reserve(db, "second", "new-model", 1, now+7202), policy.ErrLimit)
	require.NoError(t, request.Finish(db, 0, 0, true, now+7202))
	require.NoError(t, second.Reserve(db, "second", "new-model", daily.LimitQuota, now+7203))
	failed, cancel := context.WithCancel(context.Background())
	cancel()
	require.Error(t, second.Finish(db.WithContext(failed), daily.LimitQuota, 2500, false, now+7204))
	require.NoError(t, second.Finish(db, 0, 0, true, now+7204))
	require.NoError(t, second.Finish(db, daily.LimitQuota, 2500, false, now+7205))
	active, err = policy.Active(db, owner.Id, now+7205)
	require.NoError(t, err)
	assert.Equal(t, invite.ID, active.ID)
	assert.Equal(t, 0.001, active.Ratio)
	assert.Equal(t, int64(3600), active.Ends-active.Starts)
	third := policy.Request{Ticket: active}
	require.ErrorIs(t, third.Reserve(db, "third", "new-model", 1, now+7205), policy.ErrLimit)
	_, err = policy.Active(db, owner.Id, now+7204+3600)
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
	active, err = policy.Active(db, owner.Id, now+7204+3600)
	require.NoError(t, err)
	assert.Equal(t, spend.ID, active.ID)
	assert.Equal(t, int64(spend.Hours)*3600, active.Ends-active.Starts)
	exerciseBilling(t, db, friend, grant)
	exerciseAdmin(t, db, friend.Id)
	past, err = policy.History(db, owner.Id, now+10*86400, true, 0)
	require.NoError(t, err)
	require.Len(t, past, 2)
	assert.Equal(t, "expired", past[0].State)
	assert.Equal(t, "expired", past[1].State)
	require.NoError(t, maintain(db, now+10*86400))
	data, err := policy.Dashboard(db, owner.Id, now+10*86400)
	require.NoError(t, err)
	assert.Empty(t, data["tickets"])
	assert.Equal(t, int64(2), data["expiredCount"])
	assert.Equal(t, int64(4), data["historyCount"])
	history, err := policy.History(db, owner.Id, now+10*86400, false, 0)
	require.NoError(t, err)
	require.Len(t, history, 4)
	assert.Equal(t, "revoked", history[0].State)
	assert.Equal(t, bonus.ID, history[0].ID)
	assert.Equal(t, past[0], history[1])
	assert.Equal(t, "used", history[2].State)
	assert.Equal(t, daily.ID, history[2].ID)
	assert.Equal(t, past[1], history[3])
	older, err := policy.History(db, owner.Id, now+10*86400, true, past[0].ID)
	require.NoError(t, err)
	assert.Equal(t, past[1:], older)
	assert.Empty(t, data["todayInvites"])
	assert.Equal(t, int64(1), data["qualified"])
	data, err = policy.Dashboard(db, friend.Id, now+10*86400)
	require.NoError(t, err)
	assert.Equal(t, "expired", data["trialState"])
	assert.Equal(t, int64(1), data["historyCount"])
	c, err = policy.Read(db, now, true)
	require.NoError(t, err)
	c.Enabled = false
	require.NoError(t, policy.Save(db, c.Settings, owner.Id, now))
	_, err = policy.History(db, owner.Id, now, false, 0)
	require.ErrorIs(t, err, policy.ErrUnavailable)
	assert.Contains(t, service.GetUserUsableGroups("default"), "default")
	assert.False(t, policy.Permitted(db, friend.Id, "benefits:default"))
	exerciseReports(t, db, owner, daily, now+10*86400)
	exerciseDisabledPreview(t, db)
	exerciseInviteTiers(t, db, owner.Id, now)
}

func exerciseInviteTiers(t *testing.T, db *gorm.DB, owner int, now int64) {
	// Place the last two reviews one second apart across midnight in Beijing.
	midnight := (now+28800)/86400*86400 - 28800 + 12*86400
	at := midnight - 1
	stored, err := policy.Read(db, at, true)
	require.NoError(t, err)
	s := policy.Defaults()
	s.Version, s.Enabled, s.Group, s.MaxInvites = stored.Version, true, "vip", 4
	s.InviteBudget = s.Rules["invite"].Cap
	for _, hours := range [][2]int{{0, 2}, {2, 1}, {1, 4}} {
		invalid := s
		invalid.FirstInviteHours, invalid.SecondInviteHours = hours[0], hours[1]
		require.ErrorIs(t, policy.Save(db, invalid, owner, at), policy.ErrInvalid)
	}
	require.NoError(t, policy.Save(db, s, owner, at))
	s.Version++
	var friends []int
	for i := range 5 {
		name := "tier-" + strconv.Itoa(i)
		friend := model.User{Username: name, Email: name + "@example.com", AffCode: name, Status: common.UserStatusEnabled}
		require.NoError(t, db.Create(&friend).Error)
		require.NoError(t, db.Create(&guard.Account{UserID: friend.Id, State: "active"}).Error)
		require.NoError(t, db.Create(&ledger.Binding{UserID: friend.Id, InviterID: owner, State: "active", ReviewedAt: at - 2, ExpiresAt: at + 86400}).Error)
		require.NoError(t, db.Create(&policy.Member{UserID: friend.Id, InviterID: owner, JoinedAt: at - 2, FirstUse: at - 1}).Error)
		friends = append(friends, friend.Id)
	}
	require.NoError(t, policy.Review(db, friends[0], at))
	require.NoError(t, policy.Review(db, friends[0], at))
	require.ErrorIs(t, policy.Review(db, friends[1], at), policy.ErrLimit)
	s.InviteBudget *= 5
	require.NoError(t, policy.Save(db, s, owner, at))
	s.Version++
	for _, friend := range friends[1:4] {
		require.NoError(t, policy.Review(db, friend, at))
	}
	require.ErrorIs(t, policy.Review(db, friends[4], at), policy.ErrLimit)
	s.FirstInviteHours, s.SecondInviteHours = 2, 3
	require.NoError(t, policy.Save(db, s, owner, at))
	require.NoError(t, policy.Review(db, friends[4], midnight))
	var hours []int
	require.NoError(t, db.Model(&policy.Ticket{}).Where("owner = ? AND kind = ? AND issued_at >= ?", owner, "invite", at).Order("id").Pluck("hours", &hours).Error)
	assert.Equal(t, []int{1, 2, 3, 3, 2}, hours)
}

func exerciseReports(t *testing.T, db *gorm.DB, owner model.User, daily policy.Ticket, now int64) {
	filter := policy.ReportFilter{Page: 2, Size: 1, User: strconv.Itoa(owner.Id)}
	claims, err := policy.Claims(db, filter, now)
	require.NoError(t, err)
	assert.Equal(t, int64(4), claims.Total)
	assert.Equal(t, int64(1), claims.Consumed)
	require.Len(t, claims.Items, 1)
	assert.Equal(t, "spend", claims.Items[0].Kind)
	assert.Equal(t, "expired", claims.Items[0].State)
	filter = policy.ReportFilter{Page: 1, Size: 10, Days: 1}
	claims, err = policy.Claims(db, filter, now)
	require.NoError(t, err)
	assert.Empty(t, claims.Items)

	start := (now+28800)/86400*86400 - 28800
	require.NoError(t, db.Create(&[]policy.Usage{
		{RequestID: "pending", UserID: owner.Id, TicketID: daily.ID, State: "reserved", Started: start, Reserved: 100},
		{RequestID: "old", UserID: owner.Id, TicketID: daily.ID, State: "settled", Started: now - 91*86400, Original: 999, Charged: 10},
		{RequestID: "previous-day", UserID: owner.Id, TicketID: daily.ID, State: "refunded", Started: start - 1},
	}).Error)
	usage, err := policy.CouponUsage(db, filter, now)
	require.NoError(t, err)
	require.Len(t, usage.Items, 1)
	assert.Equal(t, "pending", usage.Items[0].RequestID)
	assert.Zero(t, usage.Users)
	assert.Zero(t, usage.Consumed)
	assert.Zero(t, usage.Settled)
	assert.Zero(t, usage.Charged)
	filter = policy.ReportFilter{Page: 2, Size: 2, TicketID: daily.ID}
	usage, err = policy.CouponUsage(db, filter, now)
	require.NoError(t, err)
	assert.Equal(t, int64(4), usage.Total)
	assert.Equal(t, int64(1), usage.Users)
	assert.Equal(t, int64(1), usage.Settled)
	assert.Equal(t, int64(1), usage.Consumed)
	assert.Equal(t, int64(daily.LimitQuota), usage.Original)
	assert.Equal(t, int64(2500), usage.Charged)
	require.Len(t, usage.Items, 2)
	assert.Equal(t, "second", usage.Items[0].RequestID)
	assert.Equal(t, owner.Username, usage.Items[0].Username)
	assert.Equal(t, "refunded", usage.Items[1].State)
	usage, err = policy.CouponUsage(db, policy.ReportFilter{Page: 1, Size: 10, State: "settled"}, now)
	require.NoError(t, err)
	assert.Equal(t, int64(2), usage.Users)
	assert.Equal(t, int64(2), usage.Total)
	assert.Equal(t, int64(2), usage.Consumed)
	usage, err = policy.CouponUsage(db, policy.ReportFilter{Page: 1, Size: 10, State: "refunded", User: owner.Username}, now)
	require.NoError(t, err)
	assert.Equal(t, int64(2), usage.Total)
	assert.Zero(t, usage.Users)
	assert.Zero(t, usage.Original)
	assert.Zero(t, usage.Charged)
}

func exerciseDisabledPreview(t *testing.T, db *gorm.DB) {
	router := gin.New()
	RegisterRoutes(router.Group("/api"))
	request := func(method, path, credential string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "/api/extensions/benefits/"+path, strings.NewReader(`{"action":"daily"}`))
		req.Header.Set("Origin", "http://example.com")
		req.Header.Set("Content-Type", "application/json")
		if credential != "" {
			req.Header.Set("Authorization", "Bearer "+credential)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}
	guest := request("GET", "public?preview=true", "")
	require.Equal(t, http.StatusOK, guest.Code)
	assert.Contains(t, guest.Body.String(), `"enabled":false`)
	assert.NotContains(t, guest.Body.String(), `"campaign"`)
	reports := []string{"admin/claims", "admin/usage"}
	for _, path := range reports {
		assert.Equal(t, http.StatusUnauthorized, request("GET", path, "").Code)
	}
	for _, tc := range []struct {
		name string
		role int
	}{
		{"member", common.RoleCommonUser},
		{"admin", common.RoleAdminUser},
		{"root", common.RoleRootUser},
	} {
		user := model.User{Username: "preview-" + tc.name, AffCode: tc.name, Role: tc.role, Status: common.UserStatusEnabled, AuthVersion: 1}
		require.NoError(t, db.Create(&user).Error)
		bundle, err := service.CreateLoginSession(user.Id, "test", "127.0.0.1", "benefits")
		require.NoError(t, err)
		response := request("GET", "public", bundle.AccessToken)
		require.Equal(t, http.StatusOK, response.Code)
		if tc.role == common.RoleCommonUser {
			assert.JSONEq(t, guest.Body.String(), response.Body.String())
			for _, path := range reports {
				assert.Equal(t, http.StatusForbidden, request("GET", path, bundle.AccessToken).Code)
			}
			continue
		}
		for _, path := range reports {
			res := request("GET", path, bundle.AccessToken)
			require.Equal(t, http.StatusOK, res.Code)
			assert.Contains(t, res.Header().Get("Cache-Control"), "no-store")
			assert.Contains(t, res.Body.String(), `"success":true`)
			assert.Contains(t, res.Body.String(), `"items":`)
			assert.NotContains(t, res.Body.String(), `"email"`)
			assert.NotContains(t, res.Body.String(), `"pool"`)
			for _, invalid := range []string{"?size=101", "?page=-1", "?days=365", "?state=ordinary", "?kind=invalid"} {
				assert.Contains(t, request("GET", path+invalid, bundle.AccessToken).Body.String(), `"success":false`)
			}
		}
		var result struct {
			Success bool
			Data    struct {
				Enabled  bool
				Campaign policy.Settings
			}
		}
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &result))
		assert.True(t, result.Success)
		assert.False(t, result.Data.Enabled)
		assert.Equal(t, "Test community", result.Data.Campaign.QQName)
		assert.Zero(t, result.Data.Campaign.Budget)
		assert.Zero(t, result.Data.Campaign.InviteBudget)
		assert.Contains(t, response.Header().Get("Cache-Control"), "no-store")
		assert.Contains(t, request("POST", "claim", bundle.AccessToken).Body.String(), `"success":false`)
		revoked, err := model.RevokeUserSession(user.Id, bundle.Session.SID, "logout")
		require.NoError(t, err)
		require.True(t, revoked)
		assert.Equal(t, http.StatusUnauthorized, request("GET", "public", bundle.AccessToken).Code)
		for _, path := range reports {
			assert.Equal(t, http.StatusUnauthorized, request("GET", path, bundle.AccessToken).Code)
		}
	}
}

func exerciseAdmin(t *testing.T, db *gorm.DB, couponOwner int) {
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
			Groups   []struct {
				Name   string
				Models []string
			}
			Stats struct{ Invited, Qualified int }
		}
	}
	require.NoError(t, common.Unmarshal(request("GET", nil), &response))
	require.True(t, response.Success)
	assert.Equal(t, 1, response.Data.Stats.Invited)
	assert.Equal(t, 1, response.Data.Stats.Qualified)
	require.Len(t, response.Data.Groups, 3)
	assert.Equal(t, "default", response.Data.Groups[0].Name)
	assert.Equal(t, []string{"ordinary"}, response.Data.Groups[0].Models)
	assert.Equal(t, "svip", response.Data.Groups[1].Name)
	assert.Equal(t, []string{}, response.Data.Groups[1].Models)
	assert.Equal(t, "vip", response.Data.Groups[2].Name)
	assert.Equal(t, []string{"gpt-5-mini", "new-model"}, response.Data.Groups[2].Models)
	s := response.Data.Settings
	s.Group = "default"
	legacy, err := common.Marshal(struct {
		policy.Settings
		Pool string `json:"pool"`
	}{s, "vip"})
	require.NoError(t, err)
	assert.Contains(t, string(request("PUT", legacy)), `"success":false`)
	s.QQName, s.QQNumber, s.QQLink = "Test community", "1234567", "https://qm.qq.com/q/changed"
	body, err := common.Marshal(struct {
		policy.Settings
		Models []string `json:"models"`
	}{s, []string{"injected-model"}})
	require.NoError(t, err)
	assert.Contains(t, string(request("PUT", body)), `"success":true`)
	require.NoError(t, common.Unmarshal(request("GET", nil), &response))
	assert.Equal(t, s.QQLink, response.Data.Settings.QQLink)
	assert.Equal(t, s.QQNumber, response.Data.Settings.QQNumber)
	assert.Equal(t, s.QQName, response.Data.Settings.QQName)
	assert.Equal(t, "default", response.Data.Settings.Group)
	assert.Equal(t, []string{"vip"}, service.FilterUserTokenAutoGroups("default", []string{"vip", "default"}))
	assert.False(t, policy.Permitted(db, couponOwner, ""))
	assert.False(t, policy.Permitted(db, couponOwner, "benefits:vip"))
	active, err := policy.Active(db, couponOwner, time.Now().Unix())
	require.NoError(t, err)
	assert.Equal(t, "benefits:default", active.Route)
	assert.Equal(t, []string{"ordinary"}, active.Models)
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
	router.GET("/v1/models", middleware.TokenAuth(), func(ctx *gin.Context) {
		require.NotNil(t, policy.Current(ctx))
		ctx.JSON(http.StatusOK, policy.Current(ctx).Ticket.Models)
	})
	router.POST("/pg/chat/completions", middleware.UserAuth(), middleware.Distribute(), func(ctx *gin.Context) { ctx.Status(http.StatusNoContent) })
	request := func(method, path, credential, origin string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(`{"action":"daily","model":"gpt-5-mini","group":"vip"}`))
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
	assert.Equal(t, 403, request("POST", "/pg/chat/completions", bundle.AccessToken, "").Code)
	for _, group := range []string{"vip", "benefits:default"} {
		direct := model.Token{UserId: owner.Id, Key: common.GetRandomString(48), Group: group, Status: common.TokenStatusEnabled, UnlimitedQuota: true, ExpiredTime: -1}
		require.NoError(t, db.Create(&direct).Error)
		assert.Equal(t, 403, request("POST", path, "sk-"+direct.Key, "").Code)
	}
	member := model.User{Username: "vip-user", AffCode: "benefit-v", Group: "vip", Status: common.UserStatusEnabled, Role: common.RoleCommonUser, AuthVersion: 1}
	require.NoError(t, db.Create(&member).Error)
	inherited := model.Token{UserId: member.Id, Key: common.GetRandomString(48), Status: common.TokenStatusEnabled, UnlimitedQuota: true, ExpiredTime: -1}
	require.NoError(t, db.Create(&inherited).Error)
	assert.Equal(t, 403, request("POST", path, "sk-"+inherited.Key, "").Code)
	assert.False(t, policy.Permitted(db, member.Id, ""))
	assert.JSONEq(t, `["gpt-5-mini"]`, request("GET", "/v1/models", "sk-"+key, "").Body.String())
	assert.Equal(t, 204, request("POST", path, "sk-"+key, "").Code)
	assert.Equal(t, 403, request("POST", path, "sk-"+key+"-1", "").Code)
	require.NoError(t, db.Model(&ticket).Update("ends", time.Now().Unix()).Error)
	assert.Equal(t, 403, request("GET", "/v1/models", "sk-"+key, "").Code)
	assert.Equal(t, 403, request("POST", path, "sk-"+key, "").Code)
	require.NoError(t, db.Model(&ticket).Update("ends", ticket.Starts+3600).Error)
}
