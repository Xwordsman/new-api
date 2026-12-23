package service

import (
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupChannelSelectAutoGroupsTest(t *testing.T) *gorm.DB {
	t.Helper()

	originalDB := model.DB
	originalMemoryCacheEnabled := common.MemoryCacheEnabled
	originalRetryTimes := common.RetryTimes
	originalAutoGroups := setting.AutoGroups2JsonString()
	originalUsableGroups := setting.UserUsableGroups2JSONString()
	originalGroupRatios := ratio_setting.GroupRatio2JSONString()
	originalMaxTokenAutoGroups := setting.GetMaxTokenAutoGroups()
	originalSmartAuto := setting.SmartAutoJSON()
	originalAutoMeasurements := AutoMeasurements.Load()

	dsn := fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}))
	model.DB = db
	common.MemoryCacheEnabled = true
	common.RetryTimes = 0

	require.NoError(t, setting.UpdateAutoGroupsByJsonString(`[]`))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":2}`))
	require.NoError(t, setting.UpdateMaxTokenAutoGroups("2"))
	require.NoError(t, setting.UpdateSmartAuto(`{"enabled":false,"groups":[],"strategy":"cost","refresh_minutes":5,"window_hours":24,"attempts":5,"allow_fallback":true,"sticky":true,"log_routes":true}`))

	t.Cleanup(func() {
		model.DB = originalDB
		common.MemoryCacheEnabled = originalMemoryCacheEnabled
		common.RetryTimes = originalRetryTimes
		require.NoError(t, setting.UpdateAutoGroupsByJsonString(originalAutoGroups))
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalUsableGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(originalGroupRatios))
		require.NoError(t, setting.UpdateMaxTokenAutoGroups(fmt.Sprintf("%d", originalMaxTokenAutoGroups)))
		require.NoError(t, setting.UpdateSmartAuto(originalSmartAuto))
		AutoMeasurements.Store(originalAutoMeasurements)

		if originalMemoryCacheEnabled && originalDB != nil &&
			originalDB.Migrator().HasTable(&model.Channel{}) && originalDB.Migrator().HasTable(&model.Ability{}) {
			model.InitChannelCache()
		}
		sqlDB, err := db.DB()
		if err == nil {
			require.NoError(t, sqlDB.Close())
		}
	})

	return db
}

func createChannelSelectAutoGroupsChannel(t *testing.T, db *gorm.DB, id int, group, modelName string) {
	t.Helper()
	priority := int64(0)
	weight := uint(100)
	require.NoError(t, db.Create(&model.Channel{
		Id:       id,
		Type:     constant.ChannelTypeOpenAI,
		Key:      fmt.Sprintf("key-%d", id),
		Status:   common.ChannelStatusEnabled,
		Name:     fmt.Sprintf("channel-%d", id),
		Weight:   &weight,
		Models:   modelName,
		Group:    group,
		Priority: &priority,
	}).Error)
	require.NoError(t, db.Create(&model.Ability{
		Group:     group,
		Model:     modelName,
		ChannelId: id,
		Enabled:   true,
		Priority:  &priority,
		Weight:    weight,
	}).Error)
}

func TestSmartAutoCandidatesHonorStrategyFallbackAndRatio(t *testing.T) {
	setupChannelSelectAutoGroupsTest(t)
	require.NoError(t, setting.UpdateSmartAuto(`{"enabled":true,"groups":["default","vip"],"strategy":"cost","refresh_minutes":5,"window_hours":24,"attempts":3,"allow_fallback":true,"sticky":true,"log_routes":true}`))
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})

	route := &model.AutoRoute{Strategy: "cost", Fallback: "vip", Sticky: true}
	assert.Equal(t, []string{"default", "vip"}, smartCandidates(ctx, "default", "smart-auto-model", route))

	route.Strategy = "custom"
	assert.Equal(t, []string{"default", "vip"}, smartCandidates(ctx, "default", "smart-auto-model", route))

	route.Strategy = "cost"
	maxRatio := 1.5
	route.MaxRatio = &maxRatio
	assert.Equal(t, []string{"default"}, smartCandidates(ctx, "default", "smart-auto-model", route))
}

func TestSmartAutoCandidatesUseStableMetricsAndKeepFallbackLast(t *testing.T) {
	setupChannelSelectAutoGroupsTest(t)
	require.NoError(t, setting.UpdateSmartAuto(`{"enabled":true,"groups":["default","vip"],"strategy":"stability","refresh_minutes":5,"window_hours":24,"attempts":3,"allow_fallback":true,"sticky":true,"log_routes":true}`))
	AutoMeasurements.Store(&AutoSnapshot{
		Updated:     time.Now(),
		WindowHours: 24,
		Groups: map[string]map[string]AutoMetrics{
			"default": {"smart-auto-model": {Stability: 0.4}},
			"vip":     {"smart-auto-model": {Stability: 0.9}},
		},
	})
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"default", "vip"})
	route := &model.AutoRoute{Strategy: "stability", Fallback: "default", Sticky: true}
	assert.Equal(t, []string{"vip", "default"}, smartCandidates(ctx, "default", "smart-auto-model", route))
}

func TestSmartAutoChannelSelectionUsesIndependentAttemptBudget(t *testing.T) {
	db := setupChannelSelectAutoGroupsTest(t)
	const modelName = "smart-auto-runtime-model"
	createChannelSelectAutoGroupsChannel(t, db, 2201, "vip", modelName)
	createChannelSelectAutoGroupsChannel(t, db, 2202, "default", modelName)
	model.InitChannelCache()
	require.NoError(t, setting.UpdateSmartAuto(`{"enabled":true,"groups":["default","vip"],"strategy":"cost","refresh_minutes":5,"window_hours":24,"attempts":2,"allow_fallback":true,"sticky":true,"log_routes":false}`))
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoRoute, &model.AutoRoute{Strategy: "cost", Fallback: "default", Sticky: true})
	common.SetContextKey(ctx, constant.ContextKeyTokenCrossGroupRetry, true)

	retry := 0
	param := &RetryParam{Ctx: ctx, TokenGroup: "auto", ModelName: modelName, RequestPath: "/v1/chat/completions", Retry: &retry}
	first, firstGroup, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, first)
	assert.Equal(t, "vip", firstGroup)
	AppendUsedChannel(ctx, first.Id)
	assert.Equal(t, 1, RelayRetryLimit(ctx))

	param.IncreaseRetry()
	second, secondGroup, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, second)
	assert.Equal(t, "default", secondGroup)
	assert.NotEqual(t, first.Id, second.Id)
	AppendUsedChannel(ctx, second.Id)

	param.IncreaseRetry()
	third, _, err := CacheGetRandomSatisfiedChannel(param)
	assert.Nil(t, third)
	assert.NoError(t, err)
}

func TestCacheGetRandomSatisfiedChannelUsesTokenAutoGroupsWhenGlobalAutoIsEmpty(t *testing.T) {
	db := setupChannelSelectAutoGroupsTest(t)
	const modelName = "auto-groups-runtime-model"
	createChannelSelectAutoGroupsChannel(t, db, 2101, "vip", modelName)
	createChannelSelectAutoGroupsChannel(t, db, 2102, "default", modelName)
	model.InitChannelCache()

	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
	common.SetContextKey(ctx, constant.ContextKeyTokenCrossGroupRetry, true)

	retry := 0
	param := &RetryParam{
		Ctx:         ctx,
		TokenGroup:  "auto",
		ModelName:   modelName,
		RequestPath: "/v1/chat/completions",
		Retry:       &retry,
	}

	first, selectedGroup, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, first)
	assert.Equal(t, 2101, first.Id)
	assert.Equal(t, "vip", selectedGroup)
	assert.Equal(t, "vip", common.GetContextKeyString(ctx, constant.ContextKeyAutoGroup))
	assert.Empty(t, setting.GetAutoGroups(), "the selection must not depend on the global Auto list")

	param.IncreaseRetry()
	second, selectedGroup, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, second)
	assert.Equal(t, 2102, second.Id)
	assert.Equal(t, "default", selectedGroup)
	assert.Equal(t, "default", common.GetContextKeyString(ctx, constant.ContextKeyAutoGroup))
}
