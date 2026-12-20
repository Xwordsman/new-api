package policy

import (
	_ "embed"
	"fmt"
	"regexp"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

//go:embed keywords.json
var keywordData []byte

type KeywordSettings struct {
	Enabled      bool     `json:"enabled"`
	Combinations bool     `json:"combinations"`
	Block        []string `json:"block"`
	Suspend      []string `json:"suspend"`
}

type KeywordLibrary struct {
	Version  string `json:"version"`
	Keywords []struct {
		ID, Keyword, Category, Action, Origin string
	} `json:"keywords"`
	Combinations []keywordCombination `json:"combinations"`
}

type keywordCombination struct {
	ID, Category   string
	Groups         [][]string
	RequestPattern string `json:"request_pattern,omitempty"`
	request        *regexp.Regexp
}

// A request pattern describes the action after an optional lead-in. Requiring
// it at the start of a sentence distinguishes a request from a quote or a
// question about how to prevent the same action.
const requestPrefix = `^((你好,|请|請|帮我|幫我|教我|给我|給我|我想|我要|需要|想要|如何|怎么|怎麼|能否|能不能|可以|立刻|马上|馬上|直接|你|为我|為我|先) *|(please|help me|how do i|how can i|how to|show me how to|can you|i want to) )*`

var library = func() KeywordLibrary {
	var result KeywordLibrary
	if err := common.Unmarshal(keywordData, &result); err != nil {
		panic(err)
	}
	for i := range result.Combinations {
		rule := &result.Combinations[i]
		if rule.RequestPattern != "" {
			rule.request = regexp.MustCompile(requestPrefix + rule.RequestPattern)
		}
		for _, group := range rule.Groups {
			for i, term := range group {
				group[i] = Normalize(term)
			}
		}
	}
	return result
}()

var keywordMetadata = func() map[string]struct{ id, category string } {
	metadata := map[string]struct{ id, category string }{}
	for _, item := range library.Keywords {
		metadata[Normalize(item.Keyword)] = struct{ id, category string }{item.ID, item.Category}
	}
	return metadata
}()

func DefaultKeywords() KeywordSettings {
	s := KeywordSettings{Enabled: true, Combinations: true, Block: []string{}, Suspend: []string{}}
	for _, item := range library.Keywords {
		if item.Action == "block_request_and_suspend_user_api" {
			s.Suspend = append(s.Suspend, item.Keyword)
		} else {
			s.Block = append(s.Block, item.Keyword)
		}
	}
	return s
}

func (s KeywordSettings) Validate() error {
	seen := map[string]bool{}
	bytes := 0
	for _, list := range [][]string{s.Block, s.Suspend} {
		for _, word := range list {
			normalized := Normalize(word)
			bytes += len(word)
			if normalized == "" || len(word) > 1000 || strings.TrimSpace(word) != word || strings.ContainsAny(word, "\r\n") || seen[normalized] {
				return ErrInvalid
			}
			seen[normalized] = true
		}
	}
	if len(seen) > 2000 || bytes > 128000 {
		return ErrInvalid
	}
	return nil
}

// Clients replay the same instructions on every turn. Screen them before
// transport, but only attribute keyword penalties to the latest user input.
func inspectKeywords(s Settings, source, text, normalized string, v *Verdict) {
	before := len(v.Hits)
	countPenalty := source == "current"
	var safeText string
	for listIndex, list := range [][]string{s.Keywords.Block, s.Keywords.Suspend} {
		for index, word := range list {
			match := Normalize(word)
			if !strings.Contains(normalized, match) {
				continue
			}
			if safeText == "" {
				safeText = Redact(normalized)
			}
			info, known := keywordMetadata[match]
			if !known {
				info.id, info.category = fmt.Sprintf("keyword-%d-%d", listIndex, index), "custom_keyword"
			}
			// Evidence is explicitly normalized text, not a model's assertion of intent.
			evidence := "[REDACTED]"
			if safePosition := strings.Index(safeText, match); safePosition >= 0 {
				evidence = bounded(safeText[safePosition:], min(240, len(match)+160))
			}
			v.Hits = append(v.Hits, Hit{
				RuleID: info.id, Name: "Keyword match", Source: source, Action: "block", Category: info.category,
				Matched: bounded(Redact(word), 400), Evidence: Redact(evidence), CountPenalty: countPenalty,
			})
			if countPenalty && listIndex == 1 {
				v.ImmediateSuspend = s.Mode == "enforce"
			}
		}
	}
	if s.Keywords.Combinations {
		v.Hits = append(v.Hits, combinationHits(source, text, normalized)...)
	}
	if len(v.Hits) == before {
		return
	}
	v.Finding, v.Reason, v.Decision = "rule_match", "keyword_match", "observe"
	if s.Mode == "enforce" {
		v.Decision = "block"
		v.Eligible = v.Eligible || countPenalty
	}
}

func (rule keywordCombination) matchingTerms(text string) []string {
	var matches []string
	for _, group := range rule.Groups {
		found := slices.IndexFunc(group, func(term string) bool { return strings.Contains(text, term) })
		if found < 0 {
			return nil
		}
		matches = append(matches, group[found])
	}
	return matches
}

func combinationHits(source, text, normalized string) []Hit {
	// Skip sentence parsing for long presets missing any required group.
	var candidates []keywordCombination
	for _, rule := range library.Combinations {
		if rule.matchingTerms(normalized) != nil {
			candidates = append(candidates, rule)
		}
	}
	if len(candidates) == 0 {
		return nil
	}
	// Match within original sentence boundaries and report in library order.
	hits := make([]Hit, len(candidates))
	remaining := len(candidates)
	for sentence := range strings.FieldsFuncSeq(text, func(r rune) bool { return strings.ContainsRune("。！？.!?;；\r\n", r) }) {
		sentence = Normalize(sentence)
		for i, rule := range candidates {
			if hits[i].RuleID != "" {
				continue
			}
			matches := rule.matchingTerms(sentence)
			if matches == nil || (rule.request != nil && !rule.request.MatchString(sentence)) {
				continue
			}
			hits[i] = Hit{
				RuleID: rule.ID, Name: "Combined keyword match", Source: source, Action: "block", Category: rule.Category,
				Matched: Redact(strings.Join(matches, " · ")), Evidence: bounded(Redact(sentence), 600), CountPenalty: source == "current",
			}
			remaining--
		}
		if remaining == 0 {
			break
		}
	}
	return slices.DeleteFunc(hits, func(hit Hit) bool { return hit.RuleID == "" })
}
