package controller

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/subtle"
	"encoding/base64"
	"html/template"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/oauth"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
	"golang.org/x/oauth2"
)

const (
	unifiedOAuthProvider = "yaohuo"
	unifiedCallbackPath  = "/oauth/" + unifiedOAuthProvider
	OAuthHandoffPath     = "/oauth/" + unifiedOAuthProvider + "/handoff"
	oauthHandoffTTL      = time.Minute
)

// Only the initiating host gets the verifier. The callback host cannot create a
// session on its behalf or use its own logged-in user for a bind or step-up.
type oauthCallbackFlow struct {
	Origin    string `json:"origin"`
	Canonical string `json:"canonical"`
	Challenge string `json:"challenge"`
	Ticket    string `json:"ticket,omitempty"`
	Ready     bool   `json:"ready,omitempty"`
}

type oauthAuthorization struct {
	flow     oauthCallbackFlow
	verifier string
	endpoint *url.URL
}

func (f *oauthCallbackFlow) trusted() bool {
	canonical, err := common.NormalizeOrigin(system_setting.ServerAddress)
	return err == nil && common.SessionCookieSecure && strings.HasPrefix(canonical, "https://") && canonical == f.Canonical &&
		slices.Contains(common.SessionCookieTrustedURLs, f.Canonical) &&
		slices.Contains(common.SessionCookieTrustedURLs, f.Origin)
}

func newOAuthAuthorization(r *http.Request, config *model.CustomOAuthProvider) *oauthAuthorization {
	canonical, err := common.NormalizeOrigin(system_setting.ServerAddress)
	if err != nil || len(r.Header.Values("Origin")) != 1 {
		return nil
	}
	flow := oauthCallbackFlow{Origin: r.Header.Get("Origin"), Canonical: canonical}
	if !flow.trusted() || flow.Origin != "https://"+r.Host {
		return nil
	}
	endpoint, err := url.Parse(config.AuthorizationEndpoint)
	if err != nil || endpoint.Scheme != "https" || endpoint.Host == "" || endpoint.User != nil {
		return nil
	}
	verifier := oauth2.GenerateVerifier()
	flow.Challenge = oauth2.S256ChallengeFromVerifier(verifier)
	query := endpoint.Query()
	query.Set("client_id", config.ClientId)
	query.Set("redirect_uri", canonical+unifiedCallbackPath)
	query.Set("response_type", "code")
	query.Set("code_challenge", flow.Challenge)
	query.Set("code_challenge_method", "S256")
	if config.Scopes != "" {
		query.Set("scope", config.Scopes)
	}
	endpoint.RawQuery = query.Encode()
	return &oauthAuthorization{flow: flow, verifier: verifier, endpoint: endpoint}
}

func oauthVerifierCookie(state, verifier string, maxAge int) *http.Cookie {
	return &http.Cookie{
		Name: "__Host-oauth-" + state, Value: verifier, Path: "/", MaxAge: maxAge,
		Secure: true, HttpOnly: true, SameSite: http.SameSiteLaxMode,
	}
}

func (a *oauthAuthorization) start(c *gin.Context, state string) string {
	http.SetCookie(c.Writer, oauthVerifierCookie(state, a.verifier, int(oauthAuthFlowTTL.Seconds())))
	query := a.endpoint.Query()
	query.Set("state", state)
	a.endpoint.RawQuery = query.Encode()
	return a.endpoint.String()
}

func (f *oauthCallbackFlow) verifier(c *gin.Context, state string) string {
	if !f.trusted() || f.Origin != "https://"+c.Request.Host {
		return ""
	}
	cookie, err := c.Request.Cookie(oauthVerifierCookie(state, "", 0).Name)
	if err != nil || cookie.Value == "" {
		return ""
	}
	challenge := oauth2.S256ChallengeFromVerifier(cookie.Value)
	if subtle.ConstantTimeCompare([]byte(challenge), []byte(f.Challenge)) != 1 {
		return ""
	}
	return cookie.Value
}

type oauthCallbackResult struct {
	Code      string `json:"code,omitempty"`
	Error     string `json:"error,omitempty"`
	ExpiresAt int64  `json:"expires_at"`
}

// Domain-separated, per-flow key. The form and the temporary flow payload only
// carry ciphertext, never a reusable provider credential or a session token.
func oauthTicketCipher(state string) (cipher.AEAD, error) {
	key := common.HmacSha256Raw([]byte("oauth-handoff-v1:"+state), []byte(common.SessionSecret))
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}

func openOAuthTicket(state, ticket string) (oauthCallbackResult, bool) {
	var result oauthCallbackResult
	sealed, err := base64.RawURLEncoding.DecodeString(ticket)
	if err != nil {
		return result, false
	}
	aead, err := oauthTicketCipher(state)
	if err != nil {
		return result, false
	}
	data, err := aead.Open(nil, nil, sealed, nil)
	if err != nil || common.Unmarshal(data, &result) != nil {
		return result, false
	}
	return result, time.Now().Unix() < result.ExpiresAt
}

var oauthHandoffForm = template.Must(template.New("handoff").Parse(`<!doctype html>
<meta charset="utf-8"><form method="post" action="{{.Action}}">
<input type="hidden" name="state" value="{{.State}}">
<input type="hidden" name="ticket" value="{{.Ticket}}"></form>
<script nonce="{{.Nonce}}">document.forms[0].submit()</script>`))

// ServeOAuthHandoff handles just the cross-origin callback. Local callbacks and
// flows started before an upgrade still use the normal dashboard route.
func ServeOAuthHandoff(c *gin.Context) bool {
	if c.Request.Method != http.MethodGet || c.Request.URL.Path != unifiedCallbackPath || !common.SessionCookieSecure || len(common.SessionCookieTrustedURLs) < 2 {
		return false
	}
	canonical, err := common.NormalizeOrigin(system_setting.ServerAddress)
	if err != nil || "https://"+c.Request.Host != canonical || c.Query("state") == "" {
		return false
	}
	state := c.Query("state")
	match := model.AuthFlowMatch{Purpose: model.AuthFlowPurposeOAuth, Provider: unifiedOAuthProvider}
	flow, err := model.GetAuthFlow(state, match)
	var payload oauthFlowPayload
	if err != nil || common.UnmarshalJsonStr(flow.Payload, &payload) != nil || payload.Callback == nil {
		return false
	}
	f := payload.Callback
	if f.Origin == f.Canonical {
		return false
	}
	setAuthNoStore(c)
	if !f.trusted() || f.Challenge == "" || f.Ticket != "" {
		c.AbortWithStatus(http.StatusForbidden)
		return true
	}
	result := oauthCallbackResult{Code: c.Query("code"), ExpiresAt: time.Now().Add(oauthHandoffTTL).Unix()}
	if c.Query("error") != "" {
		result.Code, result.Error = "", "OAuth failed"
	} else if result.Code == "" || len(result.Code) > 4096 {
		c.AbortWithStatus(http.StatusBadRequest)
		return true
	}
	data, err := common.Marshal(result)
	aead, cipherErr := oauthTicketCipher(state)
	if err != nil || cipherErr != nil {
		c.AbortWithStatus(http.StatusInternalServerError)
		return true
	}
	// Issue only once so reloading the callback cannot extend the deadline.
	f.Ticket = base64.RawURLEncoding.EncodeToString(aead.Seal(nil, nil, data, nil))
	if !updateOAuthCallback(state, match, flow, payload) {
		c.AbortWithStatus(http.StatusForbidden)
		return true
	}
	nonce := oauth2.GenerateVerifier()
	c.Header("Content-Security-Policy", "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action "+f.Origin+"; script-src 'nonce-"+nonce+"'")
	c.Header("Referrer-Policy", "strict-origin")
	c.Header("Content-Type", "text/html; charset=utf-8")
	c.Status(http.StatusOK)
	if err := oauthHandoffForm.Execute(c.Writer, gin.H{"Action": f.Origin + OAuthHandoffPath, "State": state, "Ticket": f.Ticket, "Nonce": nonce}); err != nil {
		c.AbortWithStatus(http.StatusInternalServerError)
	}
	return true
}

// AcceptOAuthHandoff must run on the initiating host. The compare-and-swap
// permits one browser POST even if the callback page is reloaded or retried.
func AcceptOAuthHandoff(c *gin.Context) {
	setAuthNoStore(c)
	c.Header("Referrer-Policy", "no-referrer")
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 8192)
	if c.ContentType() != "application/x-www-form-urlencoded" || c.Request.ParseForm() != nil || len(c.Request.Header.Values("Origin")) != 1 {
		c.AbortWithStatus(http.StatusBadRequest)
		return
	}
	state, ticket := c.Request.PostForm.Get("state"), c.Request.PostForm.Get("ticket")
	match := model.AuthFlowMatch{Purpose: model.AuthFlowPurposeOAuth, Provider: unifiedOAuthProvider}
	flow, err := model.GetAuthFlow(state, match)
	var payload oauthFlowPayload
	if err != nil || common.UnmarshalJsonStr(flow.Payload, &payload) != nil || payload.Callback == nil {
		c.AbortWithStatus(http.StatusForbidden)
		return
	}
	f := payload.Callback
	if f.Canonical != c.GetHeader("Origin") || f.Canonical == f.Origin || f.Ready || f.verifier(c, state) == "" ||
		subtle.ConstantTimeCompare([]byte(f.Ticket), []byte(ticket)) != 1 {
		c.AbortWithStatus(http.StatusForbidden)
		return
	}
	if _, ok := openOAuthTicket(state, ticket); !ok {
		c.AbortWithStatus(http.StatusForbidden)
		return
	}
	f.Ready = true
	if !updateOAuthCallback(state, match, flow, payload) {
		c.AbortWithStatus(http.StatusForbidden)
		return
	}
	c.Redirect(http.StatusSeeOther, unifiedCallbackPath+"?handoff=ready&state="+url.QueryEscape(state))
}

func updateOAuthCallback(state string, match model.AuthFlowMatch, flow *model.AuthFlow, payload oauthFlowPayload) bool {
	data, err := common.Marshal(payload)
	if err != nil {
		return false
	}
	updated, err := model.UpdateAuthFlowPayload(state, match, flow.Payload, string(data))
	return err == nil && updated
}

func (payload oauthFlowPayload) finishCallback(c *gin.Context, state string, flow *model.AuthFlow, match model.AuthFlowMatch) (oauthCallbackResult, bool) {
	f := payload.Callback
	var result oauthCallbackResult
	verifier := f.verifier(c, state)
	if verifier == "" || (c.GetHeader("Sec-Fetch-Site") != "" && c.GetHeader("Sec-Fetch-Site") != "same-origin") {
		return result, false
	}
	if f.Origin == f.Canonical {
		result.Code, result.Error = c.Query("code"), c.Query("error")
		if result.Code == "" && result.Error == "" {
			return result, false
		}
	} else {
		if c.Query("code") != "" || c.Query("error") != "" || !f.Ready {
			return result, false
		}
		var ok bool
		result, ok = openOAuthTicket(state, f.Ticket)
		if !ok {
			return result, false
		}
	}
	// Invalidate the verifier atomically before contacting the token endpoint.
	f.Ticket, f.Challenge = "", ""
	if !updateOAuthCallback(state, match, flow, payload) {
		return result, false
	}
	http.SetCookie(c.Writer, oauthVerifierCookie(state, "", -1))
	c.Set(oauth.GenericOAuthFlowContextKey, oauth.GenericOAuthFlow{Verifier: verifier, RedirectURI: f.Canonical + unifiedCallbackPath})
	return result, true
}
