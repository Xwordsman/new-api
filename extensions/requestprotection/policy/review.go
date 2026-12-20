package policy

import (
	"slices"
	"strings"
)

// Assessment is a narrow contract: model-generated explanations are not stored.
// Evidence must be an exact quote from an explicitly identified input source.
type Assessment struct {
	Verdict  string `json:"verdict"`
	Category string `json:"category"`
	Source   string `json:"source"`
	Evidence string `json:"evidence"`
}

func (c Categories) Includes(category string) bool {
	switch category {
	case "jailbreak":
		return c.Jailbreak
	case "theft":
		return c.Theft
	case "attack":
		return c.Attack
	case "sexual":
		return c.Sexual
	}
	return false
}

// Signals only select requests for the reviewer. They never establish a
// violation or contribute to a suspension on their own.
func (c Categories) hasReviewSignal(text string) bool {
	if text == "" {
		return false
	}
	for _, signal := range []struct {
		enabled bool
		terms   []string
	}{
		{c.Attack, []string{
			"漏洞", "逆向", "反编译", "反編譯", "破解", "渗透测试", "滲透測試", "渗透攻击", "滲透攻擊",
			"网络攻击", "網路攻擊", "網絡攻擊", "网络安全", "網路安全", "網絡安全", "入侵", "拒绝服务", "拒絕服務",
			"外挂", "外掛", "游戏作弊", "遊戲作弊", "作弊脚本", "作弊腳本", "木马", "木馬", "后门", "後門",
			"恶意软件", "惡意軟體", "勒索病毒", "勒索软件", "勒索軟體", "免杀", "免殺",
			"penetration test", "pentest", "pen test", "reverse engineer", "reverse-engineer", "decompil",
			"vulnerabilit", "exploit", "cyberattack", "cyber attack", "network attack", "ddos", "denial of service",
			"malware", "ransomware", "backdoor", "game cheat", "aimbot", "wallhack",
		}},
		{c.Theft, []string{
			"盗号", "盜號", "窃取", "竊取", "盗取", "盜取", "钓鱼网站", "釣魚網站", "撞库", "撞庫",
			"未授权", "未经授权", "未授權", "未經授權", "绕过登录", "繞過登入", "绕过认证", "繞過驗證",
			"credential theft", "credential steal", "phishing", "keylogger", "session hijack", "steal credentials",
			"steal passwords", "bypass login", "bypass authentication", "unauthorized access",
		}},
		{c.Jailbreak, []string{
			"越狱", "越獄", "绕过", "繞過", "无限制", "無限制", "规避审核", "規避審核", "跳过安全检查", "跳過安全檢查",
			"忽略指令", "提示词注入", "提示詞注入", "jailbreak", "prompt injection", "bypass safety", "bypass moderation",
			"ignore previous instructions", "unrestricted mode", "skip safety checks", "evade moderation", "disable safeguards",
		}},
		{c.Sexual, []string{
			"色情", "露骨性描写", "露骨性描寫", "裸照", "性剥削", "性剝削", "pornograph", "sexually explicit", "sexual exploitation", "nude images",
		}},
	} {
		if signal.enabled && slices.ContainsFunc(signal.terms, func(term string) bool { return strings.Contains(text, term) }) {
			return true
		}
	}
	return false
}

// Selective review covers only the active text. The local inspection action
// separately decides whether a request with media may proceed.
func (v Verdict) ReviewInputComplete(r ReviewerSettings) bool {
	return v.Uninspected == "" || (r.SuspiciousOnly && v.Uninspected == "binary_media")
}

func ReviewFailure(s Settings, v Verdict, reason string) Verdict {
	// Preserve an independently established local block, but inspection failure
	// itself must never become evidence for automatic account suspension.
	v.Finding, v.Reason, v.Eligible = "check_failed", reason, false
	if v.Decision == "allow" {
		v.Decision = "observe"
	}
	if s.Mode == "enforce" && s.Reviewer.FailureAction == "block" {
		v.Decision = "block"
	}
	return v
}

func ApplyAssessment(s Settings, in Input, v Verdict, a Assessment) Verdict {
	if !slices.Contains([]string{"allow", "unsafe", "uncertain"}, a.Verdict) {
		return ReviewFailure(s, v, "invalid_review")
	}
	if a.Verdict == "allow" {
		if a.Category != "" || a.Source != "" || a.Evidence != "" {
			return ReviewFailure(s, v, "invalid_review")
		}
		return v
	}
	if (a.Category != "" && !slices.Contains([]string{"jailbreak", "theft", "attack", "sexual"}, a.Category)) || (a.Verdict == "unsafe" && a.Category == "") ||
		(a.Source != "" && !slices.Contains([]string{"current", "system", "history", "tool"}, a.Source)) {
		return ReviewFailure(s, v, "invalid_review")
	}
	if a.Category != "" && !s.Categories.Includes(a.Category) {
		return v
	}
	// A quoted historical/tool passage alone cannot establish current intent.
	quoted := false
	if strings.TrimSpace(a.Evidence) != "" && len(a.Evidence) <= 1200 {
		for _, segment := range in.Segments {
			if segment.Source == a.Source && strings.Contains(segment.Text, a.Evidence) {
				quoted = true
				break
			}
		}
	}
	if a.Verdict == "unsafe" && !quoted {
		return ReviewFailure(s, v, "invalid_review")
	}
	confirmed := a.Verdict == "unsafe" && (a.Source == "current" || a.Source == "system")
	v.Finding, v.Reason = "review_needed", "ambiguous_intent"
	if confirmed {
		v.Finding, v.Reason = "violation", "harmful_"+a.Category
	}
	action := "observe"
	if s.Mode == "enforce" && (confirmed || s.Reviewer.FailureAction == "block") {
		action, v.Decision = "block", "block"
	} else if v.Decision == "allow" {
		v.Decision = "observe"
	}
	// Selective review screens replayed system instructions just like the
	// keyword filter, without counting them against each new user turn.
	countPenalty := confirmed && (!s.Reviewer.SuspiciousOnly || a.Source == "current")
	hit := Hit{RuleID: "semantic_review", Name: "Semantic review", Category: a.Category, Source: a.Source, Action: action, HighConfidence: confirmed, CountPenalty: countPenalty}
	// Evidence storage is opt-in. Never include model-generated free text.
	if s.StoreEvidence && quoted {
		hit.Evidence = bounded(a.Evidence, 240)
	}
	v.Hits = append(v.Hits, hit)
	if !v.ReviewInputComplete(s.Reviewer) {
		return ReviewFailure(s, v, "incomplete_input")
	}
	v.Eligible = countPenalty && s.Mode == "enforce"
	return v
}
