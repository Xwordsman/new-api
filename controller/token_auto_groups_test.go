package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/extensions/groupdisplay"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func configureTokenAutoGroupsTest(t *testing.T, maxCount string, autoGroups string) {
	t.Helper()
	originalMax := setting.GetMaxTokenAutoGroups()
	originalAutoGroups := setting.AutoGroups2JsonString()
	originalUsableGroups := setting.UserUsableGroups2JSONString()
	originalRatios := ratio_setting.GroupRatio2JSONString()
	require.NoError(t, setting.UpdateMaxTokenAutoGroups(maxCount))
	require.NoError(t, setting.UpdateAutoGroupsByJsonString(autoGroups))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":1}`))
	t.Cleanup(func() {
		require.NoError(t, setting.UpdateMaxTokenAutoGroups(stringInt(originalMax)))
		require.NoError(t, setting.UpdateAutoGroupsByJsonString(originalAutoGroups))
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalUsableGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(originalRatios))
	})
}

func stringInt(value int) string {
	return fmt.Sprintf("%d", value)
}

func setupTokenAutoGroupsControllerTest(t *testing.T) *model.User {
	t.Helper()
	db := setupTokenControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.User{}))
	user := &model.User{
		Id:       101,
		Username: "token-auto-user",
		Password: "password",
		Group:    "default",
		Status:   common.UserStatusEnabled,
	}
	require.NoError(t, db.Create(user).Error)
	return user
}

func baseAutoTokenRequest(name string) map[string]any {
	return map[string]any{
		"name":              name,
		"expired_time":      -1,
		"remain_quota":      0,
		"unlimited_quota":   true,
		"group":             "auto",
		"cross_group_retry": true,
	}
}

func newTokenAutoGroupsAuthenticatedContext(t *testing.T, method string, target string, body any, userID int) (*gin.Context, *httptest.ResponseRecorder) {
	t.Helper()
	ctx, recorder := newAuthenticatedContext(t, method, target, body, userID)
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	return ctx, recorder
}

func TestAddTokenEmptyAutoGroupsInheritGlobalAuto(t *testing.T) {
	tests := []struct {
		name         string
		includeField bool
		value        any
	}{
		{name: "omitted"},
		{name: "null", includeField: true, value: nil},
		{name: "empty array", includeField: true, value: []string{}},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			configureTokenAutoGroupsTest(t, "5", `["default","vip"]`)
			user := setupTokenAutoGroupsControllerTest(t)
			request := baseAutoTokenRequest("create-" + test.name)
			if test.includeField {
				request["auto_groups"] = test.value
			}

			ctx, recorder := newTokenAutoGroupsAuthenticatedContext(t, http.MethodPost, "/api/token/", request, user.Id)
			AddToken(ctx)

			response := decodeAPIResponse(t, recorder)
			require.True(t, response.Success, response.Message)
			var token model.Token
			require.NoError(t, model.DB.Where("name = ?", request["name"]).First(&token).Error)
			assert.Empty(t, token.AutoGroups)
			assert.True(t, token.CrossGroupRetry)
			payload, err := common.Marshal(buildMaskedTokenResponse(&token))
			require.NoError(t, err)
			var responseData map[string]any
			require.NoError(t, common.Unmarshal(payload, &responseData))
			assert.Nil(t, responseData["auto_groups"])
		})
	}
}

func TestAddTokenPersistsOrderedAutoGroupsSnapshot(t *testing.T) {
	configureTokenAutoGroupsTest(t, "5", `["default","vip"]`)
	user := setupTokenAutoGroupsControllerTest(t)
	request := baseAutoTokenRequest("ordered-snapshot")
	request["auto_groups"] = []string{"vip", "default"}

	ctx, recorder := newTokenAutoGroupsAuthenticatedContext(t, http.MethodPost, "/api/token/", request, user.Id)
	AddToken(ctx)
	require.True(t, decodeAPIResponse(t, recorder).Success)

	var token model.Token
	require.NoError(t, model.DB.Where("name = ?", "ordered-snapshot").First(&token).Error)
	assert.JSONEq(t, `["vip","default"]`, token.AutoGroups)

	getCtx, getRecorder := newTokenAutoGroupsAuthenticatedContext(t, http.MethodGet, "/api/token/"+stringInt(token.Id), nil, user.Id)
	getCtx.Params = append(getCtx.Params, gin.Param{Key: "id", Value: stringInt(token.Id)})
	GetToken(getCtx)
	getResponse := decodeAPIResponse(t, getRecorder)
	require.True(t, getResponse.Success)
	var data struct {
		AutoGroups []string `json:"auto_groups"`
	}
	require.NoError(t, common.Unmarshal(getResponse.Data, &data))
	assert.Equal(t, []string{"vip", "default"}, data.AutoGroups)
}

func TestSmartAutoTokenAuthorizationDatabaseMatrix(t *testing.T) {
	require.NoError(t, i18n.Init())
	withSelfUseModeEnabled(t)
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip(dialect.env + " is not configured")
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			migrateTokenControllerTestDB(t, db)
			user := model.User{Username: "smart-auto-owner", Group: "default", Status: common.UserStatusEnabled}
			require.NoError(t, db.Create(&user).Error)
			require.NoError(t, db.Create(&[]model.Ability{
				{Group: "vip", Model: "vip-model", ChannelId: 1, Enabled: true},
				{Group: "default", Model: "expensive-model", ChannelId: 2, Enabled: true},
			}).Error)
			verifySmartAutoTokenAuthorization(t, user.Id)
		})
	}
}

func verifySmartAutoTokenAuthorization(t *testing.T, userID int) {
	t.Helper()
	configureTokenAutoGroupsTest(t, "5", `[]`)
	original := setting.SmartAutoJSON()
	t.Cleanup(func() { require.NoError(t, setting.UpdateSmartAuto(original)) })
	const enabled = `{"enabled":true,"groups":["vip","default"],"strategy":"cost","refresh_minutes":5,"window_hours":24,"attempts":2,"allow_fallback":true,"sticky":true,"log_routes":true}`
	const ratios = `{"default":2,"vip":1}`
	require.NoError(t, setting.UpdateSmartAuto(enabled))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(ratios))
	request := baseAutoTokenRequest("smart-auto")
	request["auto_groups"] = []string{"vip", "default"}
	request["auto_route"] = map[string]any{"strategy": "speed", "fallback": "default", "max_ratio": 1, "sticky": true}
	ctx, recorder := newTokenAutoGroupsAuthenticatedContext(t, http.MethodPost, "/api/token/", request, userID)
	AddToken(ctx)
	response := decodeAPIResponse(t, recorder)
	require.True(t, response.Success, response.Message)
	var token model.Token
	require.NoError(t, model.DB.Where("user_id = ?", userID).First(&token).Error)

	// A partial edit must preserve the route. An invalid edit must not replace it.
	request = baseAutoTokenRequest("renamed")
	request["id"] = token.Id
	ctx, recorder = newTokenAutoGroupsAuthenticatedContext(t, http.MethodPut, "/api/token/", request, userID)
	UpdateToken(ctx)
	require.True(t, decodeAPIResponse(t, recorder).Success)
	request["auto_route"] = map[string]any{"strategy": "cost", "max_ratio": 0.5}
	ctx, recorder = newTokenAutoGroupsAuthenticatedContext(t, http.MethodPut, "/api/token/", request, userID)
	UpdateToken(ctx)
	require.False(t, decodeAPIResponse(t, recorder).Success)

	ctx, recorder = newTokenAutoGroupsAuthenticatedContext(t, http.MethodGet, "/api/token/"+stringInt(token.Id), nil, userID)
	ctx.Params = gin.Params{{Key: "id", Value: stringInt(token.Id)}}
	GetToken(ctx)
	response = decodeAPIResponse(t, recorder)
	require.True(t, response.Success, response.Message)
	var data tokenResponse
	require.NoError(t, common.Unmarshal(response.Data, &data))
	require.NotNil(t, data.Token)
	assert.True(t, data.Key == token.GetMaskedKey() && data.Key != token.Key)
	assert.Equal(t, "renamed", data.Name)
	assert.Equal(t, []string{"vip", "default"}, data.AutoGroups)
	assert.Equal(t, &model.AutoRoute{Strategy: "speed", Fallback: "default", MaxRatio: common.GetPointer(1.0), Sticky: true}, data.AutoRoute)

	router := gin.New()
	router.GET("/v1/models", middleware.TokenAuth(), func(c *gin.Context) { ListModels(c, constant.ChannelTypeOpenAI) })
	listModels := func() *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, "/v1/models", nil)
		req.Header.Set("Authorization", "Bearer sk-"+token.Key)
		result := httptest.NewRecorder()
		router.ServeHTTP(result, req)
		return result
	}
	assert.Equal(t, map[string]struct{}{"vip-model": {}}, decodeListModelsResponse(t, listModels()))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default"}`))
	assert.Equal(t, http.StatusForbidden, listModels().Code)
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":2,"vip":1.01}`))
	assert.Equal(t, http.StatusForbidden, listModels().Code)
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(ratios))
	require.NoError(t, setting.UpdateSmartAuto(`{"enabled":false,"strategy":"cost","refresh_minutes":5,"window_hours":24,"attempts":2}`))
	assert.Equal(t, http.StatusForbidden, listModels().Code)
	require.NoError(t, setting.UpdateSmartAuto(enabled))
	assert.Equal(t, http.StatusOK, listModels().Code)
	require.NoError(t, model.DB.Model(&token).Update("expired_time", common.GetTimestamp()-1).Error)
	assert.Equal(t, http.StatusUnauthorized, listModels().Code)
}

func TestUpdateTokenAutoGroupsTriStateAndNonAutoCleanup(t *testing.T) {
	tests := []struct {
		name               string
		includeField       bool
		value              any
		group              string
		expectedAutoGroups string
		expectedRetry      bool
	}{
		{name: "omitted preserves", group: "auto", expectedAutoGroups: `["vip","default"]`, expectedRetry: true},
		{name: "null inherits", includeField: true, value: nil, group: "auto", expectedRetry: true},
		{name: "empty inherits", includeField: true, value: []string{}, group: "auto", expectedRetry: true},
		{name: "non auto clears and disables retry", includeField: true, value: []string{"vip"}, group: "default"},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			configureTokenAutoGroupsTest(t, "5", `["default","vip"]`)
			user := setupTokenAutoGroupsControllerTest(t)
			token := seedToken(t, model.DB, user.Id, "update-auto", "update-auto-key")
			token.Group = "auto"
			token.CrossGroupRetry = true
			require.NoError(t, token.SetAutoGroups([]string{"vip", "default"}))
			require.NoError(t, model.DB.Save(token).Error)

			request := baseAutoTokenRequest("updated-auto")
			request["id"] = token.Id
			request["status"] = common.TokenStatusEnabled
			request["group"] = test.group
			if test.includeField {
				request["auto_groups"] = test.value
			}
			ctx, recorder := newTokenAutoGroupsAuthenticatedContext(t, http.MethodPut, "/api/token/", request, user.Id)
			UpdateToken(ctx)
			response := decodeAPIResponse(t, recorder)
			require.True(t, response.Success, response.Message)

			var updated model.Token
			require.NoError(t, model.DB.First(&updated, token.Id).Error)
			if test.expectedAutoGroups == "" {
				assert.Empty(t, updated.AutoGroups)
			} else {
				assert.JSONEq(t, test.expectedAutoGroups, updated.AutoGroups)
			}
			assert.Equal(t, test.expectedRetry, updated.CrossGroupRetry)
		})
	}
}

func TestAddTokenRejectsInvalidAutoGroups(t *testing.T) {
	tests := []struct {
		name     string
		maxCount string
		groups   []string
	}{
		{name: "over limit", maxCount: "1", groups: []string{"default", "vip"}},
		{name: "duplicate", maxCount: "5", groups: []string{"default", "default"}},
		{name: "auto pseudo group", maxCount: "5", groups: []string{"auto"}},
		{name: "unavailable", maxCount: "5", groups: []string{"missing"}},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			configureTokenAutoGroupsTest(t, test.maxCount, `["default","vip"]`)
			user := setupTokenAutoGroupsControllerTest(t)
			request := baseAutoTokenRequest("invalid-" + test.name)
			request["auto_groups"] = test.groups

			ctx, recorder := newTokenAutoGroupsAuthenticatedContext(t, http.MethodPost, "/api/token/", request, user.Id)
			AddToken(ctx)

			response := decodeAPIResponse(t, recorder)
			assert.False(t, response.Success)
			var count int64
			require.NoError(t, model.DB.Model(&model.Token{}).Count(&count).Error)
			assert.Zero(t, count)
		})
	}
}

func TestGetTokenAutoGroupsReturnsFullFilteredGlobalOrderAndLimit(t *testing.T) {
	configureTokenAutoGroupsTest(t, "1", `["vip","missing","default"]`)
	user := setupTokenAutoGroupsControllerTest(t)

	ctx, recorder := newTokenAutoGroupsAuthenticatedContext(t, http.MethodGet, "/api/token/auto-groups", nil, user.Id)
	GetTokenAutoGroups(ctx)

	response := decodeAPIResponse(t, recorder)
	require.True(t, response.Success, response.Message)
	var data struct {
		Groups   []string `json:"groups"`
		MaxCount int      `json:"max_count"`
	}
	require.NoError(t, common.Unmarshal(response.Data, &data))
	assert.Equal(t, []string{"vip", "default"}, data.Groups)
	assert.Equal(t, 1, data.MaxCount)
}

func TestGroupDisplayOrderAppliesAfterPermissionsAndPreservesAutoRouting(t *testing.T) {
	initModelListColumnNames(t)
	configureTokenAutoGroupsTest(t, "5", `["default","vip"]`)
	originalOrder := setting.GroupDisplayOrderJSONString()
	require.NoError(t, setting.UpdateGroupDisplayOrder(`["hidden","vip","default","deleted"]`))
	t.Cleanup(func() { require.NoError(t, setting.UpdateGroupDisplayOrder(originalOrder)) })
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":0.8,"hidden":3,"member":2}`))
	user := setupTokenAutoGroupsControllerTest(t)
	require.NoError(t, model.DB.Model(user).Update("group", "member").Error)
	userGroup, err := model.GetUserGroup(user.Id, true)
	require.NoError(t, err)
	require.Equal(t, "member", userGroup)
	require.NoError(t, model.DB.AutoMigrate(&model.Option{}))
	_, err = groupdisplay.Save(model.DB, groupdisplay.Settings{
		Categories: []groupdisplay.Category{{ID: "public", Name: "Public"}, {ID: "private", Name: "Private"}},
		Groups: map[string]groupdisplay.Appearance{
			"vip":    {Category: "public", DisplayName: "Premium route"},
			"hidden": {Category: "private", Description: "Private details"},
		},
	})
	require.NoError(t, err)

	adminCtx, adminRecorder := newTokenAutoGroupsAuthenticatedContext(t, http.MethodGet, "/api/group/", nil, user.Id)
	GetGroups(adminCtx)
	var adminGroups []string
	require.NoError(t, common.Unmarshal(decodeAPIResponse(t, adminRecorder).Data, &adminGroups))
	assert.Equal(t, []string{"hidden", "vip", "default", "member"}, adminGroups)

	ctx, recorder := newTokenAutoGroupsAuthenticatedContext(t, http.MethodGet, "/api/user/groups", nil, user.Id)
	GetUserGroups(ctx)
	var response struct {
		Success bool `json:"success"`
		Groups  map[string]struct {
			Ratio float64 `json:"ratio"`
			Desc  string  `json:"desc"`
		} `json:"data"`
		Order   []string              `json:"group_order"`
		Display groupdisplay.Settings `json:"display"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success)
	assert.Equal(t, []string{"vip", "default", "member"}, response.Order)
	assert.NotContains(t, response.Groups, "hidden")
	assert.NotContains(t, response.Groups, "deleted")
	assert.Equal(t, 0.8, response.Groups["vip"].Ratio)
	assert.Equal(t, "VIP", response.Groups["vip"].Desc)
	assert.Equal(t, 2.0, response.Groups["member"].Ratio)
	assert.Equal(t, "Premium route", response.Display.Groups["vip"].DisplayName)
	assert.NotContains(t, response.Display.Groups, "hidden")
	assert.Equal(t, []groupdisplay.Category{{ID: "public", Name: "Public"}}, response.Display.Categories)
	assert.Zero(t, response.Display.Revision)

	autoCtx, autoRecorder := newTokenAutoGroupsAuthenticatedContext(t, http.MethodGet, "/api/token/auto-groups", nil, user.Id)
	GetTokenAutoGroups(autoCtx)
	var auto struct {
		Groups []string `json:"groups"`
	}
	require.NoError(t, common.Unmarshal(decodeAPIResponse(t, autoRecorder).Data, &auto))
	assert.Equal(t, []string{"default", "vip"}, auto.Groups)
}
