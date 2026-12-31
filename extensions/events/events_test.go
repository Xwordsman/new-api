package events

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/events/newyear"
	"github.com/QuantumNous/new-api/extensions/oauthreward/policy"
	"github.com/QuantumNous/new-api/extensions/redemptionshop"
	"github.com/QuantumNous/new-api/extensions/referral/ledger"
	"github.com/QuantumNous/new-api/extensions/registrationrisk/guard"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/groupdiscount"
	"github.com/QuantumNous/new-api/setting/operation_setting"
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

func testEvent() Event {
	return Event{Slug: "1212", State: "published", Title: "双十二", StartsAt: 100, EndsAt: 200, Color: "#ce3026", Icon: "gift", NavLabel: "12.12", Recommended: 200, Groups: []string{"default", "private"}, Tiers: []Tier{{Amount: 50, Bonus: 3}, {Amount: 200, Bonus: 15, URL: "https://example.org/code"}}}
}

func TestEventVisibility(t *testing.T) {
	s := Settings{Events: []Event{testEvent()}}
	assert.Nil(t, s.published("1212", 99))
	assert.NotNil(t, s.published("", 100))
	assert.Nil(t, s.published("", 200))
	assert.NotNil(t, s.published("1212", 200))
	for _, state := range []string{"draft", "offline", "archived"} {
		s.Events[0].State = state
		assert.Nil(t, s.published("1212", 150))
		assert.Nil(t, s.published("", 150))
	}
	s.Events[0].State = "published"
	s.Events = append(s.Events, testEvent())
	assert.ErrorIs(t, s.normalizeAndValidate(), errInvalid)
	s.Events[1].Slug = "new"
	s.Events[1].StartsAt = 120
	assert.Equal(t, "new", s.published("", 120).Slug)
	s.Events[1].Tiers[1].URL = "javascript:alert(1)"
	assert.ErrorIs(t, s.normalizeAndValidate(), errInvalid)
}

func TestEventGroupOffers(t *testing.T) {
	groups := setting.UserUsableGroups2JSONString()
	ratios := ratio_setting.GroupRatio2JSONString()
	custom := ratio_setting.GroupGroupRatio2JSONString()
	runtime := groupdiscount.Default
	t.Cleanup(func() {
		groupdiscount.Default = runtime
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(groups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(ratios))
		require.NoError(t, ratio_setting.UpdateGroupGroupRatioByJSONString(custom))
	})
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"public":"visible"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"public":2,"private":3}`))
	require.NoError(t, ratio_setting.UpdateGroupGroupRatioByJSONString(`{"member":{"public":1.5}}`))
	groupdiscount.Default = &groupdiscount.Runtime{}
	require.NoError(t, groupdiscount.Default.Load(`{"revision":1,"groups":[{"group":"public","promotion":{"enabled":true,"starts_at":100,"ends_at":200,"factor":0.8}}]}`))
	names := []string{"private", "public"}
	before := groupOffers(names, "", 0, false, time.Unix(99, 0))
	require.Len(t, before, 1)
	assert.Equal(t, "public", before[0].Name)
	assert.Nil(t, before[0].Ratio)
	assert.Equal(t, &groupdiscount.ScheduledOffer{StartsAt: 100, EndsAt: 200, Factor: 0.8}, before[0].Next)
	active := groupOffers(names, "member", 1, false, time.Unix(100, 0))
	require.Len(t, active, 1)
	require.NotNil(t, active[0].Ratio)
	assert.InDelta(t, 1.2, *active[0].Ratio*active[0].Factor, 1e-12)
	assert.Equal(t, int64(200), active[0].Until)
	require.NoError(t, groupdiscount.Default.Load(`{"revision":2,"groups":[{"group":"public","promotion":{"enabled":true,"factor":0.8}}],"user_ratios":[{"user_id":23,"group":"public","ratio":1.1}]}`))
	personal := groupOffers(names, "member", 23, false, time.Unix(100, 0))
	require.Len(t, personal, 1)
	require.NotNil(t, personal[0].Ratio)
	assert.Equal(t, 1.1, *personal[0].Ratio*personal[0].Factor)
}

func TestEventCenter(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector = sqlite.Open(t.TempDir() + "/events.db")
			if dialect != "sqlite" {
				dsn := os.Getenv("EVENTS_TEST_" + strings.ToUpper(dialect) + "_DSN")
				if dsn == "" {
					t.Skip("dedicated database is not configured")
				}
				require.Contains(t, dsn, "/events_test_")
				if dialect == "mysql" {
					driver = mysql.Open(dsn)
				} else {
					driver = postgres.Open(dsn)
				}
			}
			db, err := gorm.Open(driver, &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
			require.NoError(t, err)
			conn, err := db.DB()
			require.NoError(t, err)
			t.Cleanup(func() { require.NoError(t, conn.Close()) })
			query := "SELECT version()"
			if dialect == "sqlite" {
				query = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, db.Raw(query).Scan(&version).Error)
			t.Log(version)
			require.NoError(t, db.AutoMigrate(&model.Option{}, &model.User{}, &model.QuotaData{},
				&ledger.Settings{}, &ledger.Binding{}, &ledger.Account{}, &ledger.Audit{}, &ledger.Signal{},
				&ledger.PaymentIdentity{}, &guard.Grant{}, &guard.Account{}, &policy.Reward{}))
			tx := db.Begin()
			require.NoError(t, tx.Error)
			oldDB := model.DB
			model.DB = tx
			payment := operation_setting.GetPaymentSetting()
			prior := *payment
			t.Cleanup(func() { model.DB = oldDB; *payment = prior; require.NoError(t, tx.Rollback().Error) })
			s, _, err := readSettings(tx)
			require.NoError(t, err)
			require.Empty(t, s.Events)
			e := testEvent()
			e.EndsAt = time.Now().Unix() + 3600
			s, err = saveSettings(tx, Settings{Events: []Event{e}})
			require.NoError(t, err)
			_, err = saveSettings(tx, Settings{Events: []Event{e}})
			assert.ErrorIs(t, err, errConflict)
			assert.Error(t, model.UpdateOption(optionKey, "{}"))
			stores, err := common.Marshal(redemptionshop.Settings{Enabled: true, Stores: []redemptionshop.Store{{ID: "shop", Name: "Codes", URL: "https://example.org/shop", Enabled: true}}})
			require.NoError(t, err)
			require.NoError(t, tx.Create(&model.Option{Key: redemptionshop.OptionKey, Value: string(stores)}).Error)
			router := gin.New()
			router.GET("/navigation", navigation)
			router.GET("/page", page)
			router.GET("/buy/:slug/:amount", buy)
			get := func(path string) *httptest.ResponseRecorder {
				w := httptest.NewRecorder()
				router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
				return w
			}
			payment.ComplianceConfirmed = false
			assert.Contains(t, get("/navigation").Body.String(), `"nav_label":"12.12"`)
			assert.Equal(t, "/events/1212", get("/buy/1212/200?revision=1").Header().Get("Location"))
			payment.ComplianceConfirmed, payment.ComplianceTermsVersion = true, operation_setting.CurrentComplianceTermsVersion
			body := get("/page").Body.String()
			assert.Contains(t, body, `"store_enabled":true`)
			assert.NotContains(t, body, "private")
			assert.NotContains(t, body, "example.org")
			assert.NotContains(t, body, `"ratio":`)
			assert.Equal(t, "https://example.org/code", get("/buy/1212/200?revision=1").Header().Get("Location"))
			assert.Equal(t, "https://example.org/shop", get("/buy/1212/50?revision=1").Header().Get("Location"))
			assert.Equal(t, "/events/1212", get("/buy/1212/50?revision=0").Header().Get("Location"))
			s.Events[0].State = "offline"
			s, err = saveSettings(tx, s)
			require.NoError(t, err)
			assert.Equal(t, "/events", get("/buy/1212/200?revision=2").Header().Get("Location"))
			assert.Contains(t, get("/navigation").Body.String(), `"link":null`)
			assert.Contains(t, get("/page?slug=1212").Body.String(), `"data":null`)
			s.Events[0].State = "published"
			s.Events[0].EndsAt = time.Now().Unix() - 1
			_, err = saveSettings(tx, s)
			require.NoError(t, err)
			assert.Contains(t, get("/page?slug=1212").Body.String(), `"store_enabled":false`)
			assert.Equal(t, "/events/1212", get("/buy/1212/200?revision=3").Header().Get("Location"))
			t.Run("NewYear", func(t *testing.T) { testNewYear(t, tx) })
		})
	}
}

func testNewYear(t *testing.T, tx *gorm.DB) {
	const unit = 500000
	previous, redis := common.QuotaPerUnit, common.RedisEnabled
	common.QuotaPerUnit, common.RedisEnabled = unit, false
	t.Cleanup(func() { common.QuotaPerUnit, common.RedisEnabled = previous, redis })
	s, _, err := readSettings(tx)
	require.NoError(t, err)
	credit, err := newyear.SaleCredit(tx, newyear.Start, "CNY", "10", 10*unit)
	require.NoError(t, err)
	assert.Equal(t, 10*unit, credit)
	assert.Nil(t, s.published("", newyear.Start-1))
	s, err = saveSettings(tx, Settings{Revision: s.Revision, NewYear: true, Events: []Event{}})
	require.NoError(t, err)
	assert.Equal(t, newYearEvent(), s.published("", newyear.Start-1))
	assert.NotNil(t, s.published(newyear.Slug, newyear.Start-1))
	assert.Empty(t, storeURL(tx, newYearEvent(), newyear.Start-1))
	assert.NotNil(t, s.published("", newyear.Start))
	assert.NotNil(t, s.published("", newyear.End-1))
	assert.Nil(t, s.published("", newyear.End))
	assert.NotNil(t, s.published(newyear.Slug, newyear.End))
	for _, tc := range []struct {
		at             int64
		currency       string
		face, expected int
	}{
		{newyear.Start - 1, "CNY", 10 * unit, 10 * unit},
		{newyear.Start, "CNY", 10 * unit, 10*unit + unit/2},
		{newyear.End - 1, "CNY", 10*unit + unit/5, 10*unit + unit/2},
		{newyear.Start, "CNY", 11 * unit, 11 * unit},
		{newyear.Start, "CNY", unit, unit},
		{newyear.Start, "USD", 10 * unit, 10 * unit},
		{newyear.End, "CNY", 10 * unit, 10 * unit},
	} {
		got, err := newyear.SaleCredit(tx, tc.at, tc.currency, "10.00", tc.face)
		require.NoError(t, err)
		assert.Equal(t, tc.expected, got, "%+v", tc)
	}
	require.NoError(t, tx.Create(&ledger.Settings{
		ID: 1, Enabled: true, RateBPS: 500, WindowDays: 30, CapQuota: unit,
		StartedAt: newyear.Start - 100, RiskSalt: "test",
	}).Error)
	policy, err := ledger.GetSettings(tx)
	require.NoError(t, err)
	terms, active, err := policy.InvitationTerms(tx, newyear.Start)
	require.NoError(t, err)
	assert.True(t, active)
	assert.Equal(t, 1000, terms.RateBPS)
	assert.Equal(t, 100*unit, terms.CapQuota)
	assert.Equal(t, 24, terms.CoolingHours)
	assert.Equal(t, 90, terms.WindowDays)
	register := func(id, initial int, at int64) {
		name := fmt.Sprintf("event-%d", id)
		require.NoError(t, tx.Create(&model.User{Id: id, Username: name, AffCode: name, Quota: initial,
			Status: common.UserStatusEnabled, CreatedAt: at}).Error)
		if id > 1 {
			require.NoError(t, ledger.Register(ledger.WithSignupContext(tx, "192.0.2.1", name), id, 1, at))
		}
	}
	wallet := func(id int) int {
		var balance int
		require.NoError(t, tx.Model(&model.User{}).Select("quota").Where("id = ?", id).Scan(&balance).Error)
		return balance
	}
	register(1, 0, newyear.Start-30)
	register(2, unit/5, newyear.Start)
	register(3, unit, newyear.Start+1)
	register(4, 0, newyear.End)
	register(5, 0, newyear.Start+2)
	require.NoError(t, tx.Create(&guard.Account{UserID: 5, State: "review"}).Error)
	var bindings []ledger.Binding
	require.NoError(t, tx.Order("user_id").Find(&bindings).Error)
	require.Len(t, bindings, 4)
	assert.Equal(t, 1000, bindings[0].RateBPS)
	assert.Equal(t, newyear.Start+90*newyear.Day, bindings[0].ExpiresAt)
	assert.Equal(t, 500, bindings[2].RateBPS)
	day2, day3 := newyear.Start+newyear.Day, newyear.Start+2*newyear.Day
	require.NoError(t, settleNewYear(tx, day2-1))
	require.NoError(t, settleNewYear(tx, day2-1))
	assert.Equal(t, unit/2, wallet(2))
	assert.Equal(t, unit, wallet(3))
	assert.Zero(t, wallet(5))
	usage := func(id int, at int64, tokens, quota int) {
		require.NoError(t, tx.Create(&model.QuotaData{UserID: id, CreatedAt: at, TokenUsed: tokens, Quota: quota}).Error)
	}
	usage(2, newyear.Start-3600, 1_000_000, unit)
	usage(2, newyear.Start, 1_000_000, 0)
	usage(2, day2-3600, 999_999, unit/10)
	usage(2, day2, 1_000_000, unit/10-1)
	usage(2, newyear.End, 1_000_000, unit)
	require.NoError(t, settleNewYear(tx, day2))
	assert.Zero(t, wallet(1))
	usage(2, day2-3600, 1, 1)
	usage(2, day2, 1, 1)
	usage(2, day3, 1_000_000, 2*unit)
	require.NoError(t, settleNewYear(tx, day3))
	assert.Equal(t, unit/5, wallet(1))
	assert.Equal(t, unit/2+unit/5, wallet(2))
	a, err := readAwards(tx)
	require.NoError(t, err)
	require.Len(t, a.pairs, 2)
	p := *a.pairs[2]
	_, err = payGift(tx, p, packetGift, 2, day3)
	assert.ErrorIs(t, err, ledger.ErrUnavailable)
	usage(2, day3, 1, unit*8/10-1)
	_, err = payGift(tx, p, packetGift, 3, day3)
	assert.ErrorIs(t, err, ledger.ErrUnavailable)
	prize, err := payGift(tx, p, packetGift, 1, day3)
	require.NoError(t, err)
	assert.Contains(t, a.remaining, prize)
	other, err := payGift(tx, p, packetGift, 2, day3)
	require.NoError(t, err)
	assert.Equal(t, prize, other)
	assert.Equal(t, unit/5+prize*unit/100, wallet(1))
	assert.Equal(t, unit/2+wallet(1), wallet(2))
	for day := range 3 {
		usage(3, newyear.Start+int64(day)*newyear.Day, 1_000_000, unit)
	}
	_, err = payGift(tx, *a.pairs[3], packetGift, 3, newyear.End)
	assert.ErrorIs(t, err, ledger.ErrUnavailable)
	require.NoError(t, settleNewYear(tx, newyear.End))
	require.NoError(t, settleNewYear(tx, newyear.End+60))
	final, err := readAwards(tx)
	require.NoError(t, err)
	require.Len(t, final.pairs, 2)
	second := final.pairs[3].prize
	assert.Positive(t, second)
	assert.Equal(t, 2*unit/5+(prize+second)*unit/100, wallet(1))
	assert.Equal(t, unit+unit/5+second*unit/100, wallet(3))
	assert.Zero(t, wallet(4))
	a.remaining[prize]--
	a.remaining[second]--
	assert.Equal(t, a.remaining, final.remaining)

	progress := func(id int) string {
		w := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(w)
		ctx.Request = httptest.NewRequest(http.MethodGet, "/new-year/progress", nil)
		ctx.Set("id", id)
		newYearProgress(ctx)
		return w.Body.String()
	}
	inviter := progress(1)
	assert.Contains(t, inviter, `"code":"event-1"`)
	assert.Contains(t, inviter, `"slot":1`)
	assert.Contains(t, inviter, `"slot":2`)
	assert.NotContains(t, inviter, `"days"`)
	invitee := progress(2)
	assert.Contains(t, invitee, `"days"`)
	assert.NotContains(t, invitee, `"slot":2`)
	assert.Contains(t, progress(4), `"pairs":[]`)
}
