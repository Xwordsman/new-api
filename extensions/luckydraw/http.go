package luckydraw

import (
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/luckydraw/policy"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type publicPrize struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Kind  string `json:"kind"`
	Quota int    `json:"quota"`
	Color string `json:"color"`
}

type publicRules struct {
	policy.Settings
	Prizes []publicPrize `json:"prizes"`
}

type publicDashboard struct {
	policy.DashboardData
	Rules publicRules `json:"rules"`
}

type publicResult struct {
	Record policy.Record `json:"record"`
	Prizes []publicPrize `json:"prizes"`
	Replay bool          `json:"replay"`
}

func publicPrizes(prizes []policy.Prize) []publicPrize {
	data := make([]publicPrize, 0, len(prizes))
	for _, prize := range prizes {
		data = append(data, publicPrize{ID: prize.ID, Name: prize.Name, Kind: prize.Kind, Quota: prize.Quota, Color: prize.Color})
	}
	return data
}

func respondResult(c *gin.Context, data *policy.Result, err error) {
	if data == nil {
		respond(c, nil, err)
		return
	}
	respond(c, publicResult{Record: data.Record, Prizes: publicPrizes(data.Prizes), Replay: data.Replay}, err)
}

func respond(c *gin.Context, data any, err error) {
	if err == nil {
		common.ApiSuccess(c, data)
		return
	}
	if policy.IsPolicyError(err) {
		common.ApiError(c, err)
		return
	}
	common.SysError("lucky draw: " + err.Error())
	common.ApiError(c, policy.ErrUnavailable)
}

func dashboard(c *gin.Context) {
	data, err := policy.Dashboard(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), time.Now())
	data.Rules.Multi = nil // Only expose the available options, never bonus weights.
	respond(c, publicDashboard{DashboardData: data, Rules: publicRules{Settings: data.Rules, Prizes: publicPrizes(data.Rules.Prizes)}}, err)
}

func result(c *gin.Context) {
	data, err := policy.ResultFor(model.DB.WithContext(c.Request.Context()), c.GetInt("id"), c.Param("key"))
	respondResult(c, data, err)
}

func draw(c *gin.Context) {
	var input struct {
		policy.DrawRequest
		Turnstile string `json:"turnstile"`
	}
	input.Count = 1
	if common.DecodeJson(http.MaxBytesReader(c.Writer, c.Request.Body, 4096), &input) != nil || !policy.ValidCount(input.Count) {
		common.ApiErrorStatus(c, http.StatusBadRequest, policy.ErrInvalid)
		return
	}
	db := model.DB.WithContext(c.Request.Context())
	previous, err := policy.ResultFor(db, c.GetInt("id"), input.Key)
	if previous != nil && previous.Record.DrawCount != input.Count {
		respond(c, nil, policy.ErrInvalid)
		return
	}
	if err != nil || previous != nil {
		respondResult(c, previous, err)
		return
	}
	s, err := policy.GetSettings(db)
	if err != nil {
		respond(c, nil, err)
		return
	}
	if !s.Enabled {
		respond(c, nil, policy.ErrDisabled)
		return
	}
	verified := false
	if s.RequireTurnstile || common.TurnstileCheckEnabled {
		if !common.TurnstileCheckEnabled || common.TurnstileSiteKey == "" || common.TurnstileSecretKey == "" {
			respond(c, nil, policy.ErrVerifyConfig)
			return
		}
		if input.Turnstile == "" || len(input.Turnstile) > 2048 {
			respond(c, nil, policy.ErrVerify)
			return
		}
		form := url.Values{"secret": {common.TurnstileSecretKey}, "response": {input.Turnstile}, "remoteip": {c.ClientIP()}}
		request, err := http.NewRequestWithContext(c.Request.Context(), http.MethodPost, "https://challenges.cloudflare.com/turnstile/v0/siteverify", strings.NewReader(form.Encode()))
		if err != nil {
			respond(c, nil, policy.ErrVerify)
			return
		}
		request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		client := http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
		response, err := client.Do(request)
		if err != nil {
			respond(c, nil, policy.ErrVerify)
			return
		}
		defer response.Body.Close()
		var proof struct {
			Success bool `json:"success"`
		}
		if response.StatusCode != http.StatusOK || common.DecodeJson(io.LimitReader(response.Body, 16<<10), &proof) != nil || !proof.Success {
			respond(c, nil, policy.ErrVerify)
			return
		}
		verified = true
	}
	data, err := model.UserLuckyDrawBatch(c.Request.Context(), c.GetInt("id"), input.DrawRequest, verified)
	if err != nil && policy.IsPolicyError(err) && err != policy.ErrVerify {
		// Only a definitive rejection lets the client discard its retry key.
		common.ApiErrorStatus(c, http.StatusOK, err, gin.H{"code": "lucky_draw_rejected"})
		return
	}
	respondResult(c, data, err)
}

func getSettings(c *gin.Context) {
	data, err := policy.GetSettings(model.DB.WithContext(c.Request.Context()))
	respond(c, data, err)
}

func putSettings(c *gin.Context) {
	var input policy.Settings
	if common.DecodeJson(http.MaxBytesReader(c.Writer, c.Request.Body, 24<<10), &input) != nil {
		respond(c, nil, policy.ErrInvalid)
		return
	}
	data, err := policy.UpdateSettings(model.DB.WithContext(c.Request.Context()), input, c.GetInt("id"))
	respond(c, data, err)
}

func paginated(c *gin.Context, query *gorm.DB, rows any) {
	page, err := strconv.Atoi(c.DefaultQuery("p", "1"))
	size, sizeErr := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	user, userErr := strconv.Atoi(c.DefaultQuery("user_id", "0"))
	if err != nil || sizeErr != nil || userErr != nil || page < 1 || page > 1000000 || size < 1 || size > 100 || user < 0 {
		respond(c, nil, policy.ErrInvalid)
		return
	}
	if user > 0 {
		query = query.Where("user_id = ?", user)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		respond(c, nil, err)
		return
	}
	order := "created_at DESC, id DESC"
	switch rows.(type) {
	case *[]policy.ChancePayment:
		order = "created_at DESC, payment_id DESC"
	case *[]siteDraw:
		query = query.Select("draws.id, draws.created_at, draws.user_id, users.username, draws.prize_name, draws.quota_awarded, draws.draw_count, draws.items, draws.bonus_quota, draws.bonus_eligible").
			Joins("LEFT JOIN users ON users.id = draws.user_id")
		order = "draws.created_at DESC, draws.id DESC"
	}
	err = query.Order(order).Offset((page - 1) * size).Limit(size).Find(rows).Error
	respond(c, gin.H{"items": rows, "total": total, "page": page, "page_size": size}, err)
}

func history(c *gin.Context) {
	rows := make([]policy.Record, 0)
	paginated(c, model.DB.WithContext(c.Request.Context()).Model(&policy.Record{}).Where("user_id = ?", c.GetInt("id")), &rows)
}

type siteDraw struct {
	ID            int               `json:"id"`
	CreatedAt     int64             `json:"created_at"`
	UserID        int               `json:"user_id"`
	Username      string            `json:"username"`
	PrizeName     string            `json:"prize_name"`
	QuotaAwarded  int               `json:"quota_awarded"`
	DrawCount     int               `json:"draw_count"`
	Items         policy.AwardItems `json:"items,omitempty" gorm:"type:text"`
	BonusEligible bool              `json:"bonus_eligible"`
	BonusQuota    int               `json:"bonus_quota"`
}

func siteHistory(c *gin.Context) {
	var rows []siteDraw
	query := model.DB.WithContext(c.Request.Context()).Table(policy.Record{}.TableName() + " AS draws")
	paginated(c, query, &rows)
}

func records(c *gin.Context) {
	rows := make([]policy.Record, 0)
	paginated(c, model.DB.WithContext(c.Request.Context()).Model(&policy.Record{}), &rows)
}

func audit(c *gin.Context) {
	rows := make([]policy.Audit, 0)
	paginated(c, model.DB.WithContext(c.Request.Context()).Model(&policy.Audit{}), &rows)
}

func snapshot(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id < 1 {
		respond(c, nil, policy.ErrInvalid)
		return
	}
	var record policy.Record
	if err := model.DB.WithContext(c.Request.Context()).First(&record, id).Error; err != nil {
		respond(c, nil, policy.ErrInvalid)
		return
	}
	var s policy.Settings
	err = common.UnmarshalJsonStr(record.Snapshot, &s)
	respond(c, gin.H{"record": record, "settings": s}, err)
}

func accounts(c *gin.Context) {
	// The paginated audit/record helper orders by creation time; accounts use
	// their user key and expose only the administrator's requested account.
	page, err := strconv.Atoi(c.DefaultQuery("p", "1"))
	size, sizeErr := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	user, userErr := strconv.Atoi(c.DefaultQuery("user_id", "0"))
	if err != nil || sizeErr != nil || userErr != nil || page < 1 || page > 1000000 || size < 1 || size > 100 || user < 0 {
		respond(c, nil, policy.ErrInvalid)
		return
	}
	query := model.DB.WithContext(c.Request.Context()).Model(&policy.Account{})
	if user > 0 {
		query = query.Where("user_id = ?", user)
	}
	if state := c.Query("state"); state != "" {
		if state != "active" && state != "paused" {
			respond(c, nil, policy.ErrInvalid)
			return
		}
		query = query.Where("state = ?", state)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		respond(c, nil, err)
		return
	}
	rows := make([]policy.Account, 0)
	err = query.Order("user_id DESC").Offset((page - 1) * size).Limit(size).Find(&rows).Error
	for i := range rows {
		balance, balanceErr := policy.ChanceBalance(rows[i])
		if balanceErr != nil {
			respond(c, nil, balanceErr)
			return
		}
		rows[i].RemainingChances = max(0, balance)
	}
	respond(c, gin.H{"items": rows, "total": total, "page": page, "page_size": size}, err)
}

func updateAccount(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	var input struct {
		State  string `json:"state"`
		Reason string `json:"reason"`
	}
	if err != nil || common.DecodeJson(http.MaxBytesReader(c.Writer, c.Request.Body, 4096), &input) != nil {
		respond(c, nil, policy.ErrInvalid)
		return
	}
	data, err := policy.UpdateAccount(model.DB.WithContext(c.Request.Context()), id, c.GetInt("id"), input.State, input.Reason)
	respond(c, data, err)
}

func summary(c *gin.Context) {
	db := model.DB.WithContext(c.Request.Context())
	var pool policy.Pool
	if err := db.First(&pool, 1).Error; err != nil {
		respond(c, nil, err)
		return
	}
	if time.Now().Unix() >= pool.NextResetAt {
		pool.DailyQuota = 0
	}
	stock := make([]policy.Stock, 0)
	if err := db.Order("prize_id ASC").Find(&stock).Error; err != nil {
		respond(c, nil, err)
		return
	}
	var multi struct {
		Batches    int64 `json:"batches"`
		Eligible   int64 `json:"eligible"`
		Hits       int64 `json:"hits"`
		BonusQuota int   `json:"bonus_quota"`
	}
	err := db.Model(&policy.Record{}).Where("draw_count > 1").Select(`COUNT(*) AS batches,
 COUNT(CASE WHEN bonus_eligible THEN 1 END) AS eligible,
 COUNT(CASE WHEN bonus_quota > 0 THEN 1 END) AS hits,
 COALESCE(SUM(bonus_quota), 0) AS bonus_quota`).Scan(&multi).Error
	respond(c, gin.H{"pool": pool, "stock": stock, "multi": multi}, err)
}

func winners(c *gin.Context) {
	db := model.DB.WithContext(c.Request.Context())
	s, err := policy.GetSettings(db)
	if err != nil {
		respond(c, nil, err)
		return
	}
	data := make([]map[string]any, 0)
	if !s.Enabled || !s.ShowWinners {
		respond(c, data, nil)
		return
	}
	var rows []policy.Record
	if err := db.Where("quota_awarded > ?", 0).Order("id DESC").Limit(12).Find(&rows).Error; err != nil {
		respond(c, nil, err)
		return
	}
	for _, row := range rows {
		// An event pseudonym conveys activity without publishing user IDs,
		// usernames, payment facts or a stable cross-event account identifier.
		data = append(data, map[string]any{"id": row.ID, "participant": "***" + strconv.Itoa(row.ID%10000), "prize_name": row.PrizeName, "draw_count": row.DrawCount, "quota_awarded": row.QuotaAwarded, "created_at": row.CreatedAt})
	}
	respond(c, data, nil)
}

func chancePayments(c *gin.Context) {
	rows := make([]policy.ChancePayment, 0)
	// Payment rows use their immutable payment key instead of a local id.
	query := model.DB.WithContext(c.Request.Context()).Model(&policy.ChancePayment{})
	paginated(c, query, &rows)
}

func adjustments(c *gin.Context) {
	rows := make([]policy.ChanceAdjustment, 0)
	paginated(c, model.DB.WithContext(c.Request.Context()).Model(&policy.ChanceAdjustment{}), &rows)
}

func adjustChances(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	var input struct {
		RequestKey string `json:"request_key"`
		Delta      int64  `json:"delta"`
		Reason     string `json:"reason"`
	}
	if err != nil || common.DecodeJson(http.MaxBytesReader(c.Writer, c.Request.Body, 4096), &input) != nil {
		respond(c, nil, policy.ErrInvalid)
		return
	}
	data, err := policy.AdjustChances(model.DB.WithContext(c.Request.Context()), id, c.GetInt("id"), input.RequestKey, input.Delta, input.Reason)
	respond(c, data, err)
}
