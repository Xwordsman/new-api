package service

import (
	"errors"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/relayconvert"
	"github.com/QuantumNous/new-api/relaykit/types"
	hosttypes "github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
)

// TieredResultWrapper wraps billingexpr.TieredResult for use at the service layer.
type TieredResultWrapper = billingexpr.TieredResult

// BuildTieredTokenParams constructs billingexpr.TokenParams from a dto.Usage,
// normalizing P and C so they mean "tokens not separately priced by the
// expression". Sub-categories (cache, image, audio) are only subtracted
// when the expression references them via their own variable.
//
// GPT-format APIs report prompt_tokens / completion_tokens as totals that
// include all sub-categories (cache, image, audio). Claude-format APIs
// report them as text-only. This function normalizes to text-only when
// sub-categories are separately priced.
//
// A long-lived cache write (Claude 1h, OpenAI 12h) without its own price
// costs a fixed multiple of the short write price: it is billed in cc, or in
// p when cc has no price either.
func BuildTieredTokenParams(usage *dto.Usage, isClaudeUsageSemantic bool, usedVars map[string]bool) billingexpr.TokenParams {
	p := float64(usage.PromptTokens)
	c := float64(usage.CompletionTokens)
	cr := float64(usage.PromptTokensDetails.CachedTokens)
	cc := float64(usage.PromptTokensDetails.CacheCreationTokensTotal())
	cc1h := float64(0)
	cc12h := float64(0)

	if usage.UsageSemantic == "anthropic" {
		// Upstreams may report the cache-write total without a full 5m/1h
		// split; the unlabelled remainder is billed as 5m writes.
		split5m, split1h := relayconvert.NormalizeCacheCreationSplit(
			usage.PromptTokensDetails.CacheCreationTokensTotal(),
			usage.ClaudeCacheCreation5mTokens,
			usage.ClaudeCacheCreation1hTokens,
		)
		cc = float64(split5m)
		cc1h = float64(split1h)
	}

	img := float64(usage.PromptTokensDetails.ImageTokens)
	imgCR := float64(0)
	if usedVars["img_cr"] && !isClaudeUsageSemantic {
		details := usage.PromptTokensDetails.CachedTokensDetails
		if details != nil && details.ImageTokens != nil {
			cachedImage := *details.ImageTokens
			cached := usage.PromptTokensDetails.CachedTokens
			image := usage.PromptTokensDetails.ImageTokens
			valid := cachedImage >= 0 && cached >= cachedImage && image >= cachedImage &&
				cached <= usage.PromptTokens && image <= usage.PromptTokens-(cached-cachedImage)
			if valid {
				remaining := cached - cachedImage
				for _, count := range []*int{details.TextTokens, details.AudioTokens} {
					if count == nil {
						continue
					}
					if *count < 0 || *count > remaining {
						valid = false
						break
					}
					remaining -= *count
				}
			}
			if valid {
				imgCR = float64(cachedImage)
				cr -= imgCR
				img -= imgCR
			} else {
				common.SysError(common.LogText("invalid image cache token breakdown; using aggregate cache billing"))
			}
		}
	}
	ai := float64(usage.PromptTokensDetails.AudioTokens)
	imgO := float64(usage.CompletionTokenDetails.ImageTokens)
	ao := float64(usage.CompletionTokenDetails.AudioTokens)

	// len = total input context length for tier condition evaluation.
	// Non-Claude: prompt_tokens already includes everything.
	// Claude: input_tokens is text-only, so add cache read + cache creation.
	inputLen := p
	if isClaudeUsageSemantic {
		inputLen = p + cr + cc + cc1h
	}

	if isClaudeUsageSemantic {
		// Anthropic input excludes cache reads and writes. When they have no
		// separate price, merge those tokens into the input category instead.
		if !usedVars["cr"] {
			p += cr
		}
		if !usedVars["cc1h"] {
			cc += cc1h * hosttypes.ClaudeCacheCreation1hMultiplier
			cc1h = 0
		}
		if !usedVars["cc"] {
			p += cc
			cc = 0
		}
	} else {
		if usedVars["cr"] {
			p -= cr
		}
		// prompt_tokens counts every cache write once. A 12h write without
		// its own price joins cc at twice its count; ccTokens keeps the real
		// count that cc takes out of p, and an unpriced cc leaves p the extra.
		cc12h = float64(usage.PromptTokensDetails.CacheWrite12hTokens())
		cc -= cc12h
		ccTokens := cc
		if usedVars["cc12h"] {
			p -= cc12h
		} else {
			ccTokens += cc12h
			cc += cc12h * hosttypes.OpenAICacheCreation12hMultiplier
			cc12h = 0
		}
		if usedVars["cc"] {
			p -= ccTokens
		} else {
			p += cc - ccTokens
			cc = 0
		}
		if usedVars["cc1h"] {
			p -= cc1h
		}
		if usedVars["img"] {
			p -= img
		}
		if usedVars["img_cr"] {
			p -= imgCR
		}
		if usedVars["ai"] {
			p -= ai
		}
		if usedVars["img_o"] {
			c -= imgO
		}
		if usedVars["ao"] {
			c -= ao
		}
	}

	// OpenAI cache-write usage reports unadjusted prefix counts, so cr + cc can
	// exceed the prompt and drive the remainder negative. Clamp at zero.
	if p < 0 {
		p = 0
	}
	if c < 0 {
		c = 0
	}

	return billingexpr.TokenParams{
		P:     p,
		C:     c,
		Len:   inputLen,
		CR:    cr,
		CC:    cc,
		CC1h:  cc1h,
		CC12h: cc12h,
		Img:   img,
		ImgCR: imgCR,
		ImgO:  imgO,
		AI:    ai,
		AO:    ao,
	}
}

func refreshTieredBillingGroup(relayInfo *relaycommon.RelayInfo) (*billingexpr.BillingSnapshot, error) {
	if relayInfo == nil {
		return nil, nil
	}
	snap := relayInfo.TieredBillingSnapshot
	if snap == nil || snap.BillingMode != "tiered_expr" {
		return nil, nil
	}

	updated := *snap
	snap = &updated
	groupRatio := relayInfo.PriceData.GroupRatioInfo.GroupRatio
	// Old and task snapshots retain their original contract. New ordinary
	// snapshots freeze both the fallback and every group alternative.
	expression := snap.ExprString
	if snap.DefaultExpr != "" && !snap.TaskUsageBilling {
		expression = snap.DefaultExpr
		if override, exists := snap.GroupExpressions[relayInfo.UsingGroup]; exists {
			expression = override
		}
	}
	request := billingexpr.RequestInput{}
	if relayInfo.BillingRequestInput != nil {
		request = *relayInfo.BillingRequestInput
	}
	previousTier, managed := request.ServiceTier, request.ManagedServiceTier
	if !snap.TaskUsageBilling {
		relayInfo.ApplyServiceTierEstimate(&request)
	}
	tierChanged := previousTier != request.ServiceTier || managed != request.ManagedServiceTier
	if expression != snap.ExprString || tierChanged {
		if billingexpr.UsedVars(expression)["u"] || relayInfo.RelayFormat == types.RelayFormatOpenAIRealtime && billingexpr.UsesFixedPricing(expression) {
			return nil, errors.New("selected group expression is incompatible with the relay protocol")
		}
		if relayInfo.BillingImageCount != nil {
			request.ImageCount = relayInfo.BillingImageCount
		}
		hash := billingexpr.ExprHashString(expression)
		cost, trace, err := billingexpr.RunExprByHashWithRequest(expression, hash, billingexpr.TokenParams{
			P: float64(snap.EstimatedPromptTokens), Len: float64(snap.EstimatedPromptTokens),
			C: float64(snap.EstimatedCompletionTokens),
		}, request)
		if err != nil {
			return nil, err
		}
		beforeGroup := cost / 1_000_000 * snap.QuotaPerUnit
		if trace.BillingUnit != billingexpr.BillingUnitRequest && snap.PreConsumeMultiplier > 0 {
			beforeGroup *= snap.PreConsumeMultiplier
		}
		snap.ExprString, snap.ExprHash, snap.ExprVersion = expression, hash, billingexpr.ExprVersion(expression)
		snap.EstimatedQuotaBeforeGroup = beforeGroup
		snap.EstimatedTier, snap.EstimatedBillingUnit, snap.EstimatedFixedPrice = trace.MatchedTier, trace.BillingUnit, trace.FixedPrice
		snap.EstimatedImageCount = trace.ImageCount
	} else if snap.GroupRatio == groupRatio {
		return snap, nil
	}
	estimatedQuotaAfterGroup := snap.EstimatedQuotaBeforeGroup * groupRatio
	estimatedQuota, err := billingexpr.QuotaRoundStrict(estimatedQuotaAfterGroup)
	if err != nil {
		return nil, err
	}
	snap.GroupRatio = groupRatio
	snap.EstimatedQuotaAfterGroup = estimatedQuota
	if tierChanged {
		relayInfo.BillingRequestInput = &request
	}
	relayInfo.TieredBillingSnapshot = snap
	relayInfo.PriceData.QuotaToPreConsume = estimatedQuota
	return snap, nil
}

// PrepareTieredBillingForSelectedGroup refreshes routing-dependent billing
// state before an upstream attempt. An existing session reserves any higher
// estimate before sending. If the initial group was free and skipped
// pre-consume, switching to a paid group creates the session at that point.
func PrepareTieredBillingForSelectedGroup(c *gin.Context, relayInfo *relaycommon.RelayInfo) *types.NewAPIError {
	smartRetry := relayInfo != nil && relayInfo.RetryIndex > 0 && TokenAutoRoute(c) != nil
	if relayInfo != nil {
		relayInfo.SelectChannelTier(c)
	}
	snap, err := refreshTieredBillingGroup(relayInfo)
	if err != nil {
		return types.NewErrorWithStatusCode(
			err,
			types.ErrorCodeModelPriceError,
			http.StatusBadRequest,
			types.ErrOptionWithSkipRetry(),
		)
	}
	if relayInfo == nil {
		return nil
	}
	price := &relayInfo.PriceData
	if snap == nil {
		if !smartRetry || price.GroupRatioInfo.GroupRatio == 0 || (price.UsePrice && price.ModelPrice == 0) || (!price.UsePrice && price.ModelRatio == 0) {
			return nil
		}
		estimate := price.ApplyOtherRatiosToFloat(relayInfo.AutoQuotaBeforeGroup * price.GroupRatioInfo.GroupRatio)
		quota, err := common.QuotaFromFloatStrict(estimate)
		if err != nil {
			return types.NewError(err, types.ErrorCodeModelPriceError, types.ErrOptionWithSkipRetry())
		}
		price.QuotaToPreConsume = quota
	} else if snap.GroupRatio == 0 {
		// An existing paid session settles at zero and refunds the reservation.
		return nil
	} else {
		price.QuotaToPreConsume = snap.EstimatedQuotaAfterGroup
	}

	price.FreeModel = false
	if relayInfo.Billing == nil {
		return PreConsumeBilling(c, price.QuotaToPreConsume, relayInfo)
	}
	reserve := relayInfo.Billing.Reserve
	if smartRetry {
		reserve = relayInfo.Billing.ReserveBeforeSubmit
	}
	if err := reserve(price.QuotaToPreConsume); err != nil {
		return types.NewError(err, types.ErrorCodeUpdateDataError, types.ErrOptionWithSkipRetry())
	}
	relayInfo.FinalPreConsumedQuota = relayInfo.Billing.GetPreConsumedQuota()
	return nil
}

// An upstream may silently serve a lower tier or upgrade an ordinary request.
// Charge at most the requested tier, and only for confirmed acceleration.
func confirmedServiceTier(requested, returned string) string {
	switch requested {
	case "fast", "priority", "ultrafast":
		switch returned {
		case "fast", "priority":
			if requested == "ultrafast" {
				return returned
			}
			return requested
		case "ultrafast":
			return requested
		}
	}
	return ""
}

// TryTieredSettle checks if the request uses tiered_expr billing and, if so,
// computes the actual quota using the captured BillingSnapshot. Returns:
//   - ok=true, quota, result  when tiered billing applies
//   - ok=false, 0, nil        when it doesn't (caller should fall through to existing logic)
func TryTieredSettle(relayInfo *relaycommon.RelayInfo, params billingexpr.TokenParams) (ok bool, quota int, result *billingexpr.TieredResult) {
	snap := relayInfo.TieredBillingSnapshot
	if snap == nil || snap.BillingMode != "tiered_expr" {
		return false, 0, nil
	}

	requestInput := billingexpr.RequestInput{}
	if relayInfo.BillingRequestInput != nil {
		requestInput = *relayInfo.BillingRequestInput
		requestInput.ServiceTier = confirmedServiceTier(requestInput.ServiceTier, relayInfo.ResponseServiceTier)
		if requestInput.ManagedServiceTier {
			requestInput.ServiceTier = relayInfo.SelectedServiceTier().Billable(requestInput.ServiceTier)
		}
		if requestInput.ClaudeSpeed == "fast" && relayInfo.ResponseClaudeSpeed != "fast" {
			requestInput.ClaudeSpeed = "standard"
		}
	}
	if relayInfo.BillingImageCount != nil {
		requestInput.ImageCount = relayInfo.BillingImageCount
	} else if snap.EstimatedImageCount != nil {
		requestInput.ImageCount = snap.EstimatedImageCount
	}

	tr, err := billingexpr.ComputeTieredQuotaWithRequest(snap, params, requestInput)
	if err != nil {
		quota = relayInfo.FinalPreConsumedQuota
		if quota <= 0 {
			quota = snap.EstimatedQuotaAfterGroup
		}
		return true, quota, nil
	}

	// Surface any single-request saturation from settlement onto RelayInfo so the
	// consume log records it under admin_info, regardless of which caller
	// (text, audio, WSS) consumes the returned quota. First non-nil wins.
	noteQuotaClamp(relayInfo, tr.Clamp)

	return true, tr.ActualQuotaAfterGroup, &tr
}

// A failed evaluation retains the reservation and its estimated billing unit.
// Successful evaluations always use the actual branch, including zero prices.
func isFixedPriceSettlement(info *relaycommon.RelayInfo, result *billingexpr.TieredResult) bool {
	if result != nil {
		return result.BillingUnit == billingexpr.BillingUnitRequest
	}
	snap := info.TieredBillingSnapshot
	return snap != nil && snap.BillingMode == "tiered_expr" && snap.EstimatedBillingUnit == billingexpr.BillingUnitRequest
}
