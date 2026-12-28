package policy

import (
	"strings"

	"github.com/QuantumNous/new-api/pkg/requestcontent"
)

func Redact(text string) string {
	return requestcontent.Redact(text)
}

// RequestEvidence stores protocol-extracted text with source labels, bounded to
// fit a MySQL TEXT column as well as SQLite/PostgreSQL. Redact before truncating
// so cutting a token cannot expose a formerly recognizable credential prefix.
func RequestEvidence(in Input) (content, preview string, truncated, redacted bool) {
	var b strings.Builder
	remaining := 60000
	segments := append([]Segment(nil), in.Segments...)
	// Keep current input visible even when a very long history fills the budget.
	for _, source := range []string{"current", "system", "history", "tool"} {
		for _, segment := range segments {
			if segment.Source != source || segment.Text == "" {
				continue
			}
			// PostgreSQL TEXT cannot contain NUL. Keep its visible escaped form.
			text := strings.ReplaceAll(segment.Text, "\x00", `\u0000`)
			safeText := Redact(text)
			redacted = redacted || safeText != text
			text = safeText
			if preview == "" {
				preview = bounded(text, 500)
			}
			part := "[" + source + "]\n" + text + "\n\n"
			if len(part) > remaining {
				truncated = true
				part = bounded(part, remaining)
			}
			b.WriteString(part)
			remaining -= len(part)
		}
	}
	return b.String(), preview, truncated || in.Uninspected != "", redacted
}
