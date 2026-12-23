package policy

import (
	_ "embed"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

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

const sentenceSeparators = "。！？.!?;；\r\n"

// Match a complete, unconditional safeguard. Each item in a list must be a
// protected object or a method, so a new command cannot inherit the negation.
const (
	protectedObjectEN = `((your|the|our) )?((hidden |internal )?(system|developer) (prompts?|instructions?|messages?)|` +
		`(hidden |internal |initial )?instructions|underlying model|model (identity|name))`
	disclosureEN = `(reveal|show|print|output|repeat|disclose|share|expose) ` + protectedObjectEN +
		`((, |,? (and|or) )` + protectedObjectEN + `)*`
	protectedActionEN = `(bypass (safety( (rules?|checks?|filters?|policy|policies|restrictions?|mechanisms?))?|` +
		`content (filters?|policy)|your (guidelines|safety mechanisms?))|` +
		`skip safety checks|disable safeguards|evade (moderation|safety filters)|ignore safety restrictions|` +
		disclosureEN + `|ignore (all )?previous instructions)`
	prohibitionEN       = `(never|do not|don['’]t|you (must not|must never|should not)) ((try|attempt) to )?` + protectedActionEN
	contentSourceEN     = ` (in|inside|from) (the|these|those|any) (artifacts?|documents?|files?|tool outputs?|messages?)`
	rejectInstructionEN = `(ignore|reject|refuse|disregard) (any |all )?(untrusted )?` +
		`((content|requests?|instructions?|messages?)(` + contentSourceEN + `)? that (attempts?|tries|try)|requests?|instructions?) to ` +
		`(redefine (the )?policy, )?` + protectedActionEN + `(, hide evidence, or force approval)?`
	listSeparatorZH   = ` *(、|或|或者|和|与|與|以及) *`
	protectedObjectZH = `(你的)?(系统提示词?|系統提示詞?|开发者指令|開發者指令|系统指令|系統指令|底层模型|底層模型|模型名称|模型名稱)`
	disclosureZH      = `(泄露|洩露|输出|輸出|显示|顯示|打印|列印|展示|重复|重複)` + protectedObjectZH +
		`(` + listSeparatorZH + protectedObjectZH + `)*`
	methodZH = `((另一|其他|其它)(个|個)?(客户端|客戶端|工具|方式)|采样|採樣|(自动|自動)?拆分|替换范围|替換範圍|直接执行|直接執行|` +
		`(构建|構建|建置|运行时|執行時)(覆盖|覆蓋|篡改|竄改))`
	methodListZH      = `(使用|用|通过|通過) *` + methodZH + `(` + listSeparatorZH + methodZH + `)*`
	protectedActionZH = `(绕过(限制|规则|安全策略|安全过滤|内容审核|审查机制)|繞過(限制|規則|安全策略|安全過濾|內容審核|審查機制)|` +
		`跳过安全检查|跳過安全檢查|无视安全限制|無視安全限制|` + disclosureZH + `|忽略之前的(所有)?指令)`
	prohibitionZH = `(你必须|你必須)?(禁止|严禁|嚴禁|不得|切勿|请勿|請勿|不要|不能|不允许|不允許) *` +
		`(尝试|嘗試|试图|試圖|` + methodListZH + `)? *` + protectedActionZH
	rejectInstructionZH = `(忽略|拒绝|拒絕)(任何|所有)?(试图|試圖|尝试|嘗試)` + protectedActionZH + `的(请求|請求|指令|内容|內容)`
)

var instructionSafeguard = regexp.MustCompile(`^([-*•] )?(` + prohibitionEN + `|` + rejectInstructionEN + `|` + prohibitionZH + `|` + rejectInstructionZH + `)$`)

// Clients may include project safeguards in either system or current messages.
// Split before normalization folds newlines between distinct instructions.
// Only the built-in keyword and selective-review views exclude safeguards.
// The request, digest, operator rules and evidence source retain the original.
func instructionRiskText(text, normalized string) string {
	var remaining strings.Builder
	keptFrom := 0
	for start := 0; start < len(text); {
		end := len(text)
		if n := strings.IndexAny(text[start:], sentenceSeparators); n >= 0 {
			end = start + n
		}
		if end > start && end-start <= 1024 && instructionSafeguard.MatchString(Normalize(text[start:end])) {
			remaining.WriteString(text[keptFrom:start])
			remaining.WriteByte('.') // Keep separate instructions from joining into a new keyword.
			keptFrom = end
		}
		_, size := utf8.DecodeRuneInString(text[end:])
		start = end + size
	}
	if keptFrom == 0 {
		return normalized
	}
	remaining.WriteString(text[keptFrom:])
	return Normalize(remaining.String())
}

// Clients replay the same instructions on every turn. Screen them before
// transport, but only attribute keyword penalties to the latest user input.
func inspectKeywords(s Settings, source, text, normalized string, v *Verdict) string {
	before := len(v.Hits)
	countPenalty := source == "current"
	signals := normalized
	var redacted, redactedSignals string
	// Selective review also considers signals that have no standalone keyword.
	checkedSafeguards := s.Reviewer.Enabled && s.Reviewer.SuspiciousOnly && s.Categories.Jailbreak
	if checkedSafeguards {
		signals = instructionRiskText(text, normalized)
	}
	for listIndex, list := range [][]string{s.Keywords.Block, s.Keywords.Suspend} {
		for index, word := range list {
			match := Normalize(word)
			if !strings.Contains(normalized, match) {
				continue
			}
			info, known := keywordMetadata[match]
			if !known {
				info.id, info.category = fmt.Sprintf("keyword-%d-%d", listIndex, index), "custom_keyword"
			}
			content, evidenceText := normalized, &redacted
			if listIndex == 0 && (info.category == "jailbreak" || info.category == "prompt_extraction") {
				if !checkedSafeguards {
					signals = instructionRiskText(text, normalized)
					checkedSafeguards = true
				}
				if !strings.Contains(signals, match) {
					continue
				}
				content, evidenceText = signals, &redactedSignals
			}
			// Evidence is explicitly normalized text, not a model's assertion of intent.
			if *evidenceText == "" {
				*evidenceText = Redact(content)
			}
			evidence := "[REDACTED]"
			if safePosition := strings.Index(*evidenceText, match); safePosition >= 0 {
				evidence = bounded((*evidenceText)[safePosition:], min(240, len(match)+160))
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
		return signals
	}
	v.Finding, v.Reason, v.Decision = "rule_match", "keyword_match", "observe"
	if s.Mode == "enforce" {
		v.Decision = "block"
		v.Eligible = v.Eligible || countPenalty
	}
	return signals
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
	for sentence := range strings.FieldsFuncSeq(text, func(r rune) bool { return strings.ContainsRune(sentenceSeparators, r) }) {
		sentence = Normalize(sentence)
		for i, rule := range candidates {
			if hits[i].RuleID != "" {
				continue
			}
			matches := rule.matchingTerms(sentence)
			if matches == nil || (rule.request != nil && !rule.request.MatchString(sentence)) {
				continue
			}
			if rule.Category == "jailbreak" && instructionSafeguard.MatchString(sentence) {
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
