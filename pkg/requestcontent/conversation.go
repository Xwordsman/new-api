package requestcontent

import (
	"bytes"
	"slices"
	"strings"

	"github.com/MoeForge/moego/ojson"
)

// Conversation projects labelled text from large agent requests. Walk message
// arrays in place, without decoding the full tree of tools, files and history.
func Conversation(body []byte, protocol string) ([]Segment, string) {
	return ReviewConversation(body, protocol, true)
}

func ReviewConversation(body []byte, protocol string, includeSystem bool) ([]Segment, string) {
	if !ojson.ValidBytes(body) {
		return nil, "unsupported_payload"
	}
	root := ojson.GetBytesNoCopy(body, "@this")
	if !root.IsObject() {
		return nil, "unsupported_payload"
	}
	var out []Segment
	var fields bytes.Buffer
	fields.WriteByte('{')
	partial := ""
	seen := map[string]bool{}
	root.ForEach(func(k, v ojson.Result) bool {
		name := k.String()
		if seen[name] {
			partial = "unsupported_payload"
			return false
		}
		seen[name] = true
		switch name {
		case "messages", "contents", "input":
			if v.IsArray() {
				parts, reason := conversationTurns(v, includeSystem)
				out = append(out, parts...)
				if reason != "" {
					partial = reason
				}
				return true
			}
		case "tools", "functions":
			if len(v.Raw) > 32768 {
				return true
			}
		case "image", "images", "audio", "file", "files", "image_url", "image_urls", "base64", "base64Array", "maskBase64":
			if len(v.Raw) > 1024 {
				partial = "binary_media"
				return true
			}
		case "system", "systemInstruction", "system_instruction", "instructions":
			if !includeSystem {
				return true
			}
		case "prompt", "negative_prompt", "query", "text", "content", "metadata":
		default:
			return true
		}
		if name == "metadata" && len(v.Raw) > 32768 {
			return true
		}
		if len(v.Raw) > 1<<20 && v.Type == ojson.String {
			source := "current"
			if strings.HasPrefix(name, "system") || name == "instructions" {
				source = "system"
			}
			out = append(out, Segment{Source: source, Text: v.String()})
			return true
		}
		if fields.Len()+len(v.Raw) > 2<<20 {
			partial = "body_limit"
			return true
		}
		if fields.Len() > 1 {
			fields.WriteByte(',')
		}
		fields.WriteString(k.Raw)
		fields.WriteByte(':')
		fields.WriteString(v.Raw)
		return true
	})
	if fields.Len() > 1 {
		fields.WriteByte('}')
		extra, reason := Extract(fields.Bytes(), protocol)
		out = append(out, extra...)
		if reason != "" && !(reason == "unsupported_payload" && len(extra) == 0 && len(out) > 0) {
			partial = reason
		}
	}
	if len(out) == 0 && partial == "" {
		partial = "unsupported_payload"
	}
	return out, partial
}

// CurrentResponseInput projects only the latest user turn from an already
// decoded Responses input. The caller treats this as incomplete context.
func CurrentResponseInput(input []byte) []Segment {
	v := ojson.GetBytesNoCopy(input, "@this")
	if v.Type == ojson.String {
		parts, _ := conversationParts(v, "current", 0)
		return parts
	}
	if !v.IsArray() {
		return nil
	}
	// Avoid decoding content strings and tool results from earlier turns.
	var latest []ojson.Result
	v.ForEach(func(_, item ojson.Result) bool {
		source, startsTurn := conversationRole(item)
		if startsTurn {
			latest = latest[:0]
		}
		if source == "current" {
			latest = append(latest, item)
			if len(latest) > 512 {
				latest = slices.Clone(latest[len(latest)-256:])
			}
		}
		return true
	})
	var current []Segment
	for _, item := range latest {
		parts, _ := conversationParts(item, "current", 0)
		for _, part := range parts {
			if part.Source == "current" {
				current = append(current, part)
			}
		}
	}
	return current
}

// Tool continuations end the last user turn even if their output is empty.
// Standalone Responses input parts, in contrast, belong to the same turn.
func conversationRole(message ojson.Result) (source string, startsTurn bool) {
	switch message.Get("role").String() {
	case "developer", "system":
		return "system", false
	case "tool", "function":
		return "tool", true
	case "user":
		return "current", true
	case "":
		switch message.Get("type").String() {
		case "", "message":
			return "current", message.IsObject()
		case "input_text", "input_image", "input_file":
			return "current", false
		case "function_call", "function_call_output", "custom_tool_call", "custom_tool_call_output", "tool_result":
			return "tool", true
		}
	}
	return "history", false
}

func conversationTurns(messages ojson.Result, includeSystem bool) ([]Segment, string) {
	var system, history, latest []Segment
	var systemIssue, latestIssue string
	messages.ForEach(func(_, message ojson.Result) bool {
		source, startsTurn := conversationRole(message)
		if source == "system" && !includeSystem {
			return true
		}
		// A tool continuation may quote the entire prior turn. Retain that
		// turn for context only, even if this result has no text or is too big.
		if startsTurn {
			for _, p := range latest {
				p.Source = "history"
				history = append(history, p)
			}
			latest = nil
			latestIssue = ""
		}
		if (source == "history" || source == "tool") && len(message.Raw) > 32768 {
			return true
		}
		parts, reason := conversationParts(message, source, 0)
		if reason != "" {
			switch source {
			case "system":
				systemIssue = reason
			case "current":
				latestIssue = reason
			}
		}
		for _, p := range parts {
			switch p.Source {
			case "current":
				latest = append(latest, p)
			case "system":
				system = append(system, p)
			default:
				history = append(history, p)
			}
		}
		if len(history) > 64 {
			history = slices.Clone(history[len(history)-32:])
		}
		if len(latest) > 4096 {
			latest = slices.Clone(latest[len(latest)-2048:])
			latestIssue = "text_limit"
		}
		if len(system) > 4096 {
			system = slices.Clone(system[len(system)-2048:])
			systemIssue = "text_limit"
		}
		return true
	})
	if latestIssue == "" {
		latestIssue = systemIssue
	}
	return append(append(system, history...), latest...), latestIssue
}

func conversationParts(v ojson.Result, source string, depth int) ([]Segment, string) {
	if depth > 12 {
		return nil, "nested_content_limit"
	}
	if source == "tool" && len(v.Raw) > 32768 {
		return nil, ""
	}
	if v.Type == ojson.String {
		value := v.String()
		if strings.TrimSpace(value) == "" {
			return nil, ""
		}
		if strings.HasPrefix(strings.TrimSpace(value), "data:") && strings.Contains(value, ";base64,") {
			return nil, "binary_media"
		}
		return []Segment{{Source: source, Text: value}}, ""
	}
	if !v.IsObject() && !v.IsArray() {
		return nil, "unsupported_payload"
	}
	kind := v.Get("type").String()
	switch kind {
	case "image", "image_url", "input_image", "audio", "input_audio", "video", "input_video", "file", "input_file", "document":
		return nil, "binary_media"
	case "function_call", "function_call_output", "custom_tool_call", "custom_tool_call_output", "tool_use", "tool_result", "server_tool_use":
		source = "tool"
	case "thinking", "redacted_thinking", "reasoning":
		return nil, ""
	}
	var out []Segment
	partial := ""
	v.ForEach(func(key, value ojson.Result) bool {
		label := source
		if v.IsObject() {
			switch key.String() {
			case "text", "content", "parts":
			case "tool_calls", "function_call", "output", "arguments", "functionResponse", "functionCall", "response", "result":
				label = "tool"
			case "inline_data", "inlineData", "file_data", "fileData", "image_url", "audio", "video", "file":
				partial = "binary_media"
				return true
			default:
				return true
			}
		}
		parts, reason := conversationParts(value, label, depth+1)
		out = append(out, parts...)
		if reason != "" && label != "tool" {
			partial = reason
		}
		if len(out) > 4096 {
			partial = "text_limit"
			out = slices.Clone(out[len(out)-2048:])
		}
		return true
	})
	if source == "tool" {
		return out, ""
	}
	if len(out) == 0 && partial == "" && source == "current" && v.IsObject() && kind != "message" && kind != "" {
		partial = "binary_or_unknown_content"
	}
	return out, partial
}
