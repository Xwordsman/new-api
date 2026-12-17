package events

import (
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/redemptionshop"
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
			require.NoError(t, db.AutoMigrate(&model.Option{}))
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
		})
	}
}
