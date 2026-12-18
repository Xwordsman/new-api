package relay

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relay/requestplugin"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/groupdiscount"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/QuantumNous/new-api/setting/request_plugin_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestGroupServiceTierForwardingAndBilling(t *testing.T) {
	saveBillingConfig(t)
	original, ratios := groupdiscount.Default, ratio_setting.GroupRatio2JSONString()
	t.Cleanup(func() {
		groupdiscount.Default = original
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(ratios))
	})
	groupdiscount.Default = &groupdiscount.Runtime{}
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"standard-channel":1,"uf-channel":1,"client-channel":1,"paid":1,"fast":1,"free":1,"free-uf":1,"client":1,"legacy":1,"half":0.5,"custom":1,"both":1,"uf-only":1,"fast-only":1,"mixed":1,"limits":1}`))
	require.NoError(t, groupdiscount.Default.Load(`{"revision":1,"service_tiers":[
        {"group":"both","mode":"auto","force_fast":true,"force_ultrafast":true,"model_tiers":{"gpt-5.6-terra":"ultrafast"}},
        {"group":"uf-only","mode":"auto","force_ultrafast":true},
        {"group":"fast-only","mode":"auto","force_fast":true},
        {"group":"mixed","mode":"auto","force_fast":true,"force_ultrafast":true,"free_fast":true,"free_ultrafast":false},
        {"group":"paid","mode":"ultrafast","ultrafast_models":["gpt-6.2-astra"]},
        {"group":"free","mode":"ultrafast","ultrafast_models":["gpt-6.2-astra"],"free_ultrafast":true,"free_fast":true},
        {"group":"free-uf","mode":"ultrafast","ultrafast_models":["gpt-6.2-astra"],"free_ultrafast":true},
        {"group":"fast","mode":"fast"},
        {"group":"custom","mode":"client","free_fast":true},
        {"group":"limits","mode":"auto","free_fast":true,"model_tiers":{"gpt-6.3-astra":"ultrafast","gpt-6.1-sol":"standard","gpt-5.6-terra":"priority"}},
        {"group":"client","mode":"client","free_fast":true,"ultrafast_models":["gpt-6.2-astra"],"standard_models":["gpt-old"]}
    ]}`))
	const expr = `tier("base", p * 2 + cr + c * 4) * ((serviceTier() == "priority" || serviceTier() == "fast") ? 2 : 1) * (serviceTier() == "ultrafast" ? 6 : 1)`
	const uf, fast = "gpt-6.2-astra", "gpt-6.3-astra"
	expressions := map[string]string{
		uf: expr, fast: expr, "gpt-old": expr, "other": expr, "gpt-image-2": expr,
		"gpt-6.3-astra-2026-12-11": expr, "gpt-6.1-sol": expr, "gpt-5.6-terra": expr,
		"gpt-6.3-astra@effort:high@thinking:on": expr, "gpt-6.2-astra-mini": expr,
		"gpt-new":      strings.ReplaceAll(expr, "serviceTier()", `param("service_tier")`),
		"gpt-fast":     `tier("priority", p * 2 + cr + c * 4) * (param("service_tier") == "fast" ? 3 : 1)`,
		"gpt-priority": `tier("fast", p * 2 + cr + c * 4) * (serviceTier() == "priority" ? 4 : 1)`,
	}
	modes := make(map[string]string, len(expressions))
	for name := range expressions {
		modes[name] = "tiered_expr"
	}
	billingModes, err := common.Marshal(modes)
	require.NoError(t, err)
	prices, err := common.Marshal(expressions)
	require.NoError(t, err)
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode": string(billingModes),
		"billing_setting.billing_expr": string(prices),
	}))
	for _, tc := range []struct {
		name, group, model, requested, sent, returned string
		reserve, charge                               int
		passthrough                                   bool
	}{
		{"channel strips UF", "standard-channel", uf, "ultrafast", "", "ultrafast", 1, 1, true},
		{"channel forces UF at base price", "uf-channel", uf, "", "ultrafast", "ultrafast", 1, 1, false},
		{"channel cannot upcharge Fast", "uf-channel", uf, "fast", "ultrafast", "ultrafast", 2, 2, true},
		{"channel free UF downgraded to paid Fast", "client-channel", uf, "ultrafast", "ultrafast", "priority", 1, 1, false},
		{"channel paid Fast", "client-channel", uf, "priority", "priority", "priority", 2, 2, false},
		{"both prefer free UF", "both", uf, "priority", "ultrafast", "ultrafast", 1, 1, true},
		{"force UF for added model", "both", "gpt-5.6-terra", "", "ultrafast", "ultrafast", 1, 1, false},
		{"limit UF to Fast per group", "limits", "gpt-5.6-terra", "ultrafast", "priority", "priority", 1, 1, true},
		{"disable acceleration per model", "limits", "gpt-6.1-sol", "fast", "", "priority", 1, 1, true},
		{"override dated Fast cap", "limits", "gpt-6.3-astra-2026-12-11", "ultrafast", "ultrafast", "ultrafast", 6, 6, false},
		{"try UF for a newly released model", "both", fast, "", "ultrafast", "ultrafast", 1, 1, false},
		{"UF for dated model", "both", "gpt-6.3-astra-2026-12-11", "ultrafast", "ultrafast", "ultrafast", 1, 1, false},
		{"UF for reasoning price variant", "both", "gpt-6.3-astra@effort:high", "ultrafast", "ultrafast", "ultrafast", 1, 1, false},
		{"new model sharing prefix", "both", "gpt-6.2-astra-mini", "", "ultrafast", "ultrafast", 1, 1, false},
		{"UF alone attempts UF", "uf-only", fast, "", "ultrafast", "ultrafast", 1, 1, false},
		{"forced free upgrade", "uf-only", fast, "fast", "ultrafast", "ultrafast", 1, 1, false},
		{"UF alone uses free UF", "uf-only", "gpt-6.1-sol", "", "ultrafast", "ultrafast", 1, 1, false},
		{"Fast alone overrides UF for free", "fast-only", uf, "ultrafast", "priority", "priority", 1, 1, true},
		{"explicit paid UF", "mixed", uf, "ultrafast", "ultrafast", "ultrafast", 6, 6, false},
		{"paid UF downgraded to free Fast", "mixed", uf, "ultrafast", "ultrafast", "priority", 6, 1, false},
		{"skip GPT image", "both", "gpt-image-2", "", "", "", 1, 1, false},
		{"unknown model uses forced tier", "both", "gpt-new", "", "ultrafast", "ultrafast", 1, 1, false},
		{"force UF", "paid", uf, "", "ultrafast", "ultrafast", 1, 1, false},
		{"Fast cap", "paid", fast, "ultrafast", "priority", "ultrafast", 2, 2, false},
		{"unconfirmed", "paid", fast, "", "priority", "", 1, 1, false},
		{"downgrade", "paid", uf, "default", "ultrafast", "priority", 1, 1, false},
		{"raw free UF", "free", uf, "priority", "ultrafast", "ultrafast", 1, 1, true},
		{"free fallback", "free", fast, "ultrafast", "priority", "priority", 1, 1, false},
		{"UF waived", "free-uf", uf, "", "ultrafast", "ultrafast", 1, 1, false},
		{"free UF fallback remains free", "free-uf", fast, "ultrafast", "priority", "priority", 1, 1, false},
		{"upstream downgrade respects free reservation", "free-uf", uf, "", "ultrafast", "priority", 1, 1, false},
		{"forced Fast", "fast", uf, "ultrafast", "priority", "priority", 2, 2, true},
		{"pass fast", "client", fast, "fast", "priority", "priority", 1, 1, false},
		{"pass UF", "client", uf, "ultrafast", "ultrafast", "ultrafast", 6, 6, false},
		{"free Fast downgrade", "client", uf, "ultrafast", "ultrafast", "priority", 6, 1, false},
		{"standard only", "client", "gpt-old", "priority", "", "priority", 1, 1, true},
		{"ordinary", "client", fast, "", "", "priority", 1, 1, false},
		{"other model keeps channel override", "paid", "other", "", "default", "", 1, 1, false},
		{"default Fast alias", "legacy", uf, "fast", "priority", "priority", 2, 2, false},
		{"default priority", "legacy", fast, "priority", "priority", "fast", 2, 2, false},
		{"priority matches fast-only pricing", "legacy", "gpt-fast", "priority", "priority", "priority", 3, 3, false},
		{"fast matches priority-only pricing", "legacy", "gpt-priority", "fast", "priority", "fast", 4, 4, false},
		{"default UF", "legacy", uf, "ultrafast", "ultrafast", "ultrafast", 6, 6, false},
		{"default UF at half group rate", "half", uf, "ultrafast", "ultrafast", "ultrafast", 3, 3, false},
		{"UF capability learned dynamically", "legacy", fast, "ultrafast", "ultrafast", "priority", 6, 2, false},
		{"default raw Fast", "legacy", uf, "fast", "priority", "default", 2, 1, true},
		{"default unconfirmed UF", "legacy", uf, "ultrafast", "ultrafast", "", 6, 1, false},
		{"default no tier", "legacy", uf, "", "", "priority", 1, 1, false},
		{"default legacy expression downgrade", "legacy", "gpt-new", "ultrafast", "ultrafast", "priority", 6, 2, false},
		{"custom client empty list", "custom", uf, "ultrafast", "ultrafast", "ultrafast", 6, 6, false},
		{"custom client Fast fallback waived", "custom", fast, "ultrafast", "ultrafast", "priority", 6, 1, false},
		{"legacy expression waived", "free", "gpt-new", "ultrafast", "priority", "priority", 1, 1, false},
		{"legacy expression complimentary upgrade", "paid", "gpt-new", "", "priority", "priority", 1, 1, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			payload := map[string]any{"model": tc.model, "input": "hello", "stream": true}
			if tc.requested != "" {
				payload["service_tier"] = tc.requested
			}
			raw, err := common.Marshal(payload)
			require.NoError(t, err)
			if tc.passthrough {
				raw = append([]byte(`{"unknown":123,"service_tier":"ultrafast",`), raw[1:]...)
			}
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(string(raw)))
			c.Request.Header.Set("Content-Type", "application/json")
			t.Cleanup(func() { common.CleanupBodyStorage(c) })
			common.SetContextKey(c, constant.ContextKeyOriginalModel, tc.model)
			common.SetContextKey(c, constant.ContextKeyUsingGroup, tc.group)
			common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeOpenAI)
			common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{PassThroughBodyEnabled: tc.passthrough})
			if mode, ok := strings.CutSuffix(tc.group, "-channel"); ok {
				if mode == "uf" {
					mode = "ultrafast"
				}
				common.SetContextKey(c, constant.ContextKeyChannelOtherSetting, dto.ChannelOtherSettings{GPTAcceleration: &dto.GPTAcceleration{Mode: mode, GPTTierFees: dto.GPTTierFees{ChargeFast: true, ChargeUltraFast: mode != "client"}}})
			}
			if tc.group == "paid" {
				common.SetContextKey(c, constant.ContextKeyChannelParamOverride, map[string]any{"service_tier": "default"})
			}
			var req dto.OpenAIResponsesRequest
			require.NoError(t, common.Unmarshal(raw, &req))
			info := relaycommon.GenRelayInfoResponses(c, &req)
			price, err := helper.ModelPriceHelper(c, info, 100, &types.TokenCountMeta{})
			require.NoError(t, err)
			assert.Equal(t, 100*tc.reserve, price.QuotaToPreConsume)
			_, body, closer, apiErr := PrepareResponsesRequest(c, info, &req)
			require.Nil(t, apiErr)
			defer closer.Close()
			wire, err := io.ReadAll(body)
			require.NoError(t, err)
			assert.Equal(t, tc.sent, gjson.GetBytes(wire, "service_tier").String())
			if tc.passthrough {
				assert.LessOrEqual(t, strings.Count(string(wire), `"service_tier"`), 1)
				assert.Equal(t, int64(123), gjson.GetBytes(wire, "unknown").Int())
				storage, err := common.GetBodyStorage(c)
				require.NoError(t, err)
				originalBody, err := storage.Bytes()
				require.NoError(t, err)
				assert.Equal(t, raw, originalBody)
			}
			frame, err := common.Marshal(map[string]any{"response": map[string]string{"service_tier": tc.returned}})
			require.NoError(t, err)
			service.NewResponsesUsageAccumulator(info).Observe(&dto.ResponsesStreamResponse{Type: "response.completed", Response: &dto.OpenAIResponsesResponse{}}, frame)
			if tc.sent != "" {
				assert.Equal(t, tc.returned, info.ResponseServiceTier)
			}
			ok, quota, result := service.TryTieredSettle(info, billingexpr.TokenParams{P: 80, CR: 20, C: 10, Len: 100})
			require.True(t, ok)
			require.NotNil(t, result)
			assert.Equal(t, 110*tc.charge, quota)
			other := service.GenerateTextOtherInfo(c, info, 0, 1, 0, 20, 0, 0, 0)
			service.InjectTieredBillingInfo(other, info, result)
			admin := gjson.Get(other.JSONString(), "admin_info")
			if tc.model == "other" || tc.model == "gpt-image-2" || (tc.group == "legacy" && tc.requested == "") {
				assert.False(t, admin.Get("forwarded_service_tier").Exists())
			} else {
				assert.Equal(t, tc.requested, admin.Get("requested_service_tier").Value())
				assert.Equal(t, tc.sent, admin.Get("forwarded_service_tier").Value())
				assert.Equal(t, tc.returned, admin.Get("returned_service_tier").Value())
			}
		})
	}

	t.Run("ordinary Chat client through Responses", func(t *testing.T) {
		received := make(chan []byte, 1)
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			body, err := io.ReadAll(r.Body)
			assert.NoError(t, err)
			received <- body
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"object":"response","status":"completed","model":"gpt-6.2-astra","service_tier":"priority","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"ok"}]}],"usage":{"input_tokens":100,"output_tokens":10,"total_tokens":110}}`)
		}))
		t.Cleanup(upstream.Close)
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		t.Cleanup(func() { common.CleanupBodyStorage(c) })
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"gpt-6.2-astra","service_tier":"fast","messages":[{"role":"user","content":"hello"}]}`))
		c.Request.Header.Set("Content-Type", "application/json")
		common.SetContextKey(c, constant.ContextKeyOriginalModel, uf)
		common.SetContextKey(c, constant.ContextKeyUsingGroup, "half")
		common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeOpenAI)
		common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, upstream.URL)
		common.SetContextKey(c, constant.ContextKeyChannelKey, "fixture-key")
		req, err := helper.GetAndValidateTextRequest(c, relayconstant.RelayModeChatCompletions)
		require.NoError(t, err)
		info := relaycommon.GenRelayInfoOpenAI(c, req)
		price, err := helper.ModelPriceHelper(c, info, 100, &types.TokenCountMeta{})
		require.NoError(t, err)
		assert.Equal(t, 100, price.QuotaToPreConsume)
		info.InitChannelMeta(c)
		adaptor := GetAdaptor(info.ApiType)
		adaptor.Init(info)
		usage, apiErr := textRequestViaResponses(c, info, adaptor, req)
		require.Nil(t, apiErr)
		require.Len(t, received, 1)
		assert.Equal(t, "priority", gjson.GetBytes(<-received, "service_tier").String())
		assert.Equal(t, "priority", info.ResponseServiceTier)
		ok, quota, _ := service.TryTieredSettle(info, billingexpr.TokenParams{P: float64(usage.PromptTokens), C: float64(usage.CompletionTokens)})
		require.True(t, ok)
		assert.Equal(t, 120, quota)
	})
}

func TestPrepareResponsesRequestDeepSeekEffectiveReasoning(t *testing.T) {
	settings := model_setting.GetGlobalSettings()
	previous := settings.PassThroughRequestEnabled
	t.Cleanup(func() { settings.PassThroughRequestEnabled = previous })
	settings.PassThroughRequestEnabled = false
	const input = `[{"type":"function_call","call_id":"c1","name":"lookup","arguments":"{}"}]`
	for _, tc := range []struct {
		name, effort, override, endpoint         string
		passthrough, replaceInput, wantReasoning bool
		globalPassthrough                        bool
	}{
		{name: "override enables thinking", effort: "none", override: "high", wantReasoning: true},
		{name: "override disables thinking", effort: "high", override: "none"},
		{name: "override replaces history", effort: "high", override: "high", replaceInput: true, wantReasoning: true},
		{name: "no override", effort: "high", wantReasoning: true},
		{name: "thinking disabled", effort: "none"},
		{name: "third party endpoint", effort: "none", override: "high", endpoint: "https://other.example"},
		{name: "passthrough bypasses overrides and normalization", effort: "none", override: "high", passthrough: true},
		{name: "global passthrough bypasses normalization", effort: "high", globalPassthrough: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			settings.PassThroughRequestEnabled = tc.globalPassthrough
			endpoint := tc.endpoint
			if endpoint == "" {
				endpoint = "https://API.DEEPSEEK.COM:443/v1"
			}
			raw := `{"model":"deepseek-flash","reasoning":{"effort":"` + tc.effort + `"},"input":` + input + `}`
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(raw))
			c.Request.Header.Set("Content-Type", "application/json")
			t.Cleanup(func() { common.CleanupBodyStorage(c) })
			common.SetContextKey(c, constant.ContextKeyOriginalModel, "deepseek-flash")
			common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeDeepSeek)
			common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, endpoint)
			common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{PassThroughBodyEnabled: tc.passthrough})
			if tc.override != "" {
				ops := []any{map[string]any{"path": "reasoning.effort", "mode": "set", "value": tc.override}, map[string]any{"path": "vendor_extension", "mode": "set", "value": "preserved"}}
				if tc.replaceInput {
					var replacement any
					require.NoError(t, common.Unmarshal([]byte(input), &replacement))
					ops = append(ops, map[string]any{"path": "input", "mode": "set", "value": replacement})
				}
				common.SetContextKey(c, constant.ContextKeyChannelParamOverride, map[string]any{"operations": ops})
			}
			var req dto.OpenAIResponsesRequest
			require.NoError(t, common.Unmarshal([]byte(raw), &req))
			info := relaycommon.GenRelayInfoResponses(c, &req)
			_, body, closer, apiErr := PrepareResponsesRequest(c, info, &req)
			require.Nil(t, apiErr)
			t.Cleanup(func() { require.NoError(t, closer.Close()) })
			wire, err := io.ReadAll(body)
			require.NoError(t, err)
			if tc.passthrough || tc.globalPassthrough {
				assert.JSONEq(t, raw, string(wire))
				return
			}
			wantEffort := tc.effort
			if tc.override != "" {
				wantEffort = tc.override
				assert.Equal(t, "preserved", gjson.GetBytes(wire, "vendor_extension").String())
			}
			assert.Equal(t, wantEffort, gjson.GetBytes(wire, "reasoning.effort").String())
			if tc.wantReasoning {
				assert.Equal(t, "reasoning", gjson.GetBytes(wire, "input.0.type").String())
				assert.Equal(t, " ", gjson.GetBytes(wire, "input.0.content.0.text").String())
				assert.Equal(t, "function_call", gjson.GetBytes(wire, "input.1.type").String())
			} else {
				assert.JSONEq(t, input, gjson.GetBytes(wire, "input").Raw)
			}
		})
	}
}

// finalizedEgressPlugin rejects a body whose first input item is reasoning,
// which only the DeepSeek finalizer adds to the test request.
const finalizedEgressPlugin = `export const meta = {apiVersion: 1, key: "rp-finalized-egress", name: "Finalized egress", version: "1.0.0", author: {name: "Test"}};
export function egress(ctx, req) {
  const input = req.body && req.body.input;
  if (Array.isArray(input) && input.length && input[0].type === "reasoning") {
    return {action: "reject", code: "finalized.seen", message: "Egress saw the finalized body"};
  }
  return {action: "continue"};
}`

func TestPrepareResponsesRequestEgressReadsTheFinalizedBody(t *testing.T) {
	settings := model_setting.GetGlobalSettings()
	previous := settings.PassThroughRequestEnabled
	t.Cleanup(func() { settings.PassThroughRequestEnabled = previous })
	settings.PassThroughRequestEnabled = false
	require.NoError(t, i18n.Init())
	plugin, err := jsplugin.DefaultRegistry.Register(finalizedEgressPlugin, jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() { _ = jsplugin.DefaultRegistry.Unregister(plugin.Meta.Key) })
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{request_plugin_setting.InstancesOption: `[{"id":"fe","name":"Finalized","plugin":"rp-finalized-egress","enabled":true,"global":true}]`}))
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{request_plugin_setting.InstancesOption: "[]"}))
	})

	raw := `{"model":"deepseek-flash","reasoning":{"effort":"high"},"input":[{"type":"function_call","call_id":"c1","name":"lookup","arguments":"{}"}]}`
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(raw))
	c.Request.Header.Set("Content-Type", "application/json")
	t.Cleanup(func() { common.CleanupBodyStorage(c) })
	common.SetContextKey(c, constant.ContextKeyOriginalModel, "deepseek-flash")
	common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeDeepSeek)
	common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, "https://api.deepseek.com")
	common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{})
	_, _, apiErr := requestplugin.Ingress(c, types.RelayFormatOpenAIResponses)
	require.Nil(t, apiErr)
	var req dto.OpenAIResponsesRequest
	require.NoError(t, common.Unmarshal([]byte(raw), &req))
	info := relaycommon.GenRelayInfoResponses(c, &req)
	_, _, closer, apiErr := PrepareResponsesRequest(c, info, &req)
	if closer != nil {
		t.Cleanup(func() { _ = closer.Close() })
	}
	require.NotNil(t, apiErr, "egress must read the reasoning item the finalizer added")
	assert.Equal(t, types.ErrorCodeRequestRejected, apiErr.GetErrorCode())
}
