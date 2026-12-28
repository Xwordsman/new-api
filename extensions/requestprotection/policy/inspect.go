package policy

import (
	"path"
	"regexp"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/pkg/requestcontent"
)

type Segment = requestcontent.Segment
type Input = requestcontent.Input

type Hit struct {
	Matched        string `json:"matched,omitempty"`
	Category       string `json:"category,omitempty"`
	Evidence       string `json:"evidence,omitempty"`
	RuleID         string `json:"rule_id"`
	Name           string `json:"name"`
	Source         string `json:"source"`
	Action         string `json:"action"`
	HighConfidence bool   `json:"high_confidence"`
	CountPenalty   bool   `json:"count_penalty"`
}
type Verdict struct {
	ReviewCandidate  bool   `json:"-"`
	ReviewAttempted  bool   `json:"review_attempted"`
	ImmediateSuspend bool   `json:"immediate_suspend"`
	Finding          string `json:"finding"`
	Reason           string `json:"reason"`
	Hits             []Hit  `json:"hits"`
	Decision         string `json:"decision"`
	Eligible         bool   `json:"eligible"`
	Digest           string `json:"digest"`
	Uninspected      string `json:"uninspected"`
}

func Normalize(text string) string {
	return requestcontent.Normalize(text)
}

func Digest(secret, purpose, text string) string {
	return requestcontent.Digest(secret, purpose, text)
}

func InScope(s Settings, in Input) bool {
	// Before routing, conservatively inspect requests that could reach a
	// protected channel. A later check binds the result to the selected channel.
	if in.ChannelID > 0 && len(s.ChannelIDs) > 0 && !slices.Contains(s.ChannelIDs, in.ChannelID) {
		return false
	}
	if slices.Contains(s.ExemptUserIDs, in.UserID) {
		return false
	}
	if len(s.Groups) > 0 && !slices.Contains(s.Groups, in.Group) {
		return false
	}
	if len(s.Protocols) > 0 && !slices.Contains(s.Protocols, in.Protocol) {
		return false
	}
	if len(s.Models) == 0 {
		return true
	}
	for _, p := range s.Models {
		if ok, _ := path.Match(p, in.Model); ok {
			return true
		}
	}
	return false
}

func Inspect(s Settings, in Input, secret string) Verdict {
	v := Verdict{Decision: "allow", Finding: "clear", Hits: []Hit{}, Uninspected: in.Uninspected}
	// Aggregate content parts of one source without mixing trustedness levels.
	texts := map[string]string{}
	var canonical strings.Builder
	remaining := s.MaxTextBytes
	// Check current input first even when history precedes it in the protocol.
	segments := slices.Clone(in.Segments)
	slices.SortStableFunc(segments, func(a, b Segment) int {
		order := []string{"current", "system", "history", "tool"}
		return slices.Index(order, a.Source) - slices.Index(order, b.Source)
	})
	builders := map[string]*strings.Builder{}
	for i, segment := range segments {
		text := segment.Text
		if len(text) > remaining {
			text = bounded(text, remaining)
			v.Uninspected = "text_limit"
		}
		remaining -= len(text)
		if text != "" {
			if builders[segment.Source] == nil {
				builders[segment.Source] = &strings.Builder{}
			}
			builders[segment.Source].WriteByte('\n')
			builders[segment.Source].WriteString(text)
		}
		if remaining == 0 {
			if i+1 < len(segments) {
				v.Uninspected = "text_limit"
			}
			break
		}
	}
	for _, source := range []string{"current", "system", "history", "tool"} {
		if builders[source] != nil {
			texts[source] = Normalize(builders[source].String())
		}
		canonical.WriteString(source)
		canonical.WriteByte(0)
		canonical.WriteString(texts[source])
		canonical.WriteByte(0)
	}
	canonical.WriteString(v.Uninspected)
	v.Digest = Digest(secret, "request-content", canonical.String())
	if !s.Enabled || !InScope(s, in) {
		return v
	}
	currentSignals, systemSignals := texts["current"], texts["system"]
	if s.Keywords.Enabled {
		if currentSignals != "" {
			currentSignals = inspectKeywords(s, "current", builders["current"].String(), currentSignals, &v)
		}
		if systemSignals != "" {
			systemSignals = inspectKeywords(s, "system", builders["system"].String(), systemSignals, &v)
		}
	}
	for _, r := range s.Rules {
		if !r.Enabled {
			continue
		}
		for _, source := range r.Sources {
			text := texts[source]
			if text == "" {
				continue
			}
			matched := r.Kind == "all"
			matchedText := []string{}
			for _, p := range r.Patterns {
				found := false
				if r.Kind == "regex" {
					re, err := regexp.Compile(p)
					found = err == nil && re.MatchString(text)
					if found {
						matchedText = append(matchedText, re.FindString(text))
					}
				} else {
					found = strings.Contains(text, Normalize(p))
					if found {
						matchedText = append(matchedText, Normalize(p))
					}
				}
				if r.Kind == "all" {
					matched = matched && found
				} else {
					matched = matched || found
				}
			}
			if !matched {
				continue
			}
			// Context is normalized and redacted before it is bounded or stored.
			evidence := "[REDACTED]"
			safeText := Redact(text)
			if len(matchedText) > 0 {
				if position := strings.Index(safeText, matchedText[0]); position >= 0 {
					evidence = bounded(safeText[position:], 320)
				}
			}
			h := Hit{RuleID: r.ID, Name: r.Name, Category: r.Category, Evidence: evidence, Source: source, Action: r.Action, HighConfidence: r.HighConfidence, CountPenalty: r.CountPenalty, Matched: bounded(Redact(strings.Join(matchedText, " · ")), 1200)}
			v.Hits = append(v.Hits, h)
			v.Finding, v.Reason = "rule_match", "custom_rule"
			if v.Decision == "allow" {
				v.Decision = "observe"
			}
			if s.Mode == "enforce" && r.Action == "block" {
				v.Decision = "block"
				// Quoted history and tool output never accrue automatic penalties.
				v.Eligible = v.Eligible || (r.HighConfidence && r.CountPenalty && (source == "current" || source == "system"))
			}
		}
	}
	// An uninspected attachment must not turn a confirmed rejection into a retryable error.
	if v.Decision != "block" && v.Uninspected != "" && s.UninspectedAction != "allow" {
		v.Finding, v.Reason = "check_failed", "incomplete_input"
		if v.Decision == "allow" {
			v.Decision = "observe"
		}
		if s.Mode == "enforce" && s.UninspectedAction == "block" {
			v.Decision = "block"
		}
	}
	if s.Mode == "enforce" && s.RequireCompleteText && slices.Contains([]string{"body_limit", "text_limit", "nested_content_limit", "unsupported_payload", "realtime_uninspected"}, v.Uninspected) {
		v.Decision = "block"
		// Incomplete inspection is a protective rejection, never a penalty.
		v.Eligible = false
		v.Finding, v.Reason = "check_failed", "incomplete_input"
	}
	if s.Reviewer.Enabled && s.Reviewer.SuspiciousOnly && v.Decision != "block" {
		v.ReviewCandidate = s.Categories.hasReviewSignal(currentSignals) || s.Categories.hasReviewSignal(systemSignals) ||
			slices.ContainsFunc(v.Hits, func(hit Hit) bool { return hit.Source == "current" || hit.Source == "system" })
	}
	// Bound persisted matching evidence independently of the request text.
	if len(v.Hits) > 40 {
		v.Hits = append(v.Hits[:40], Hit{RuleID: "more-matches", Name: "Additional matches omitted", Source: v.Hits[40].Source, Action: "observe"})
	}
	return v
}

func Extract(body []byte, protocol string) ([]Segment, string) {
	return requestcontent.Extract(body, protocol)
}
