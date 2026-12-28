// Package requestcontent handles protocol text independently of moderation rules.
package requestcontent

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"regexp"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

// Normalize deliberately does not decode base64 or execute client content.
func Normalize(text string) string {
	return NormalizeText(text, false)
}

// A preserved line break occupies the same byte as a folded space, so a
// keyword's offsets also locate its context in the line-aware view.
func NormalizeText(text string, keepLines bool) string {
	text = norm.NFKC.String(text)
	var b strings.Builder
	var separator byte
	for _, r := range text {
		if unicode.Is(unicode.Cf, r) {
			continue
		}
		if unicode.IsSpace(r) {
			if b.Len() > 0 && separator != '\n' {
				separator = ' '
				if keepLines && (r == '\n' || r == '\r') {
					separator = '\n'
				}
			}
			continue
		}
		if separator != 0 {
			b.WriteByte(separator)
			separator = 0
		}
		b.WriteRune(unicode.ToLower(r))
	}
	return b.String()
}

func Digest(secret, purpose, text string) string {
	h := hmac.New(sha256.New, []byte(secret))
	h.Write([]byte(purpose))
	h.Write([]byte{0})
	h.Write([]byte(text))
	return hex.EncodeToString(h.Sum(nil))
}

var credentialPatterns = []*regexp.Regexp{
	regexp.MustCompile(`(?i)\b(?:sk|sess|ghp|gho|ghu|ghs|github_pat)[-_][a-z0-9_-]{12,}`),
	regexp.MustCompile(`(?i)\b(?:Bearer|Basic)\s+[a-z0-9_./+=:-]+`),
	regexp.MustCompile(`(?i)((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|authorization|cookie|密码|密钥)["']?\s*[:=]\s*["']?)[^\s,"';&}]+`),
	regexp.MustCompile(`-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)`),
	regexp.MustCompile(`\beyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+`),
	regexp.MustCompile(`(https?://)[^\s/@]+:[^\s/@]+@`),
}

// Redact masks recognizable credentials in request text and matched evidence.
// Headers and the original transport body are never copied to the event.
func Redact(text string) string {
	for index, pattern := range credentialPatterns {
		replacement := "[REDACTED]"
		if index == 2 {
			replacement = "${1}[REDACTED]"
		}
		if index == 5 {
			replacement = "${1}[REDACTED]@"
		}
		text = pattern.ReplaceAllString(text, replacement)
	}
	return text
}
