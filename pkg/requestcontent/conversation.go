package requestcontent

import (
	"bytes"
	"slices"
	"strings"

	"github.com/tidwall/gjson"
)

// Conversation projects labelled text from large agent requests. Walk message
// arrays in place, without decoding the full tree of tools, files and history.
func Conversation(body []byte, protocol string) ([]Segment, string) {
	if !gjson.ValidBytes(body) {
		return nil, "unsupported_payload"
	}
	root := gjson.ParseBytes(body)
	if !root.IsObject() {
		return nil, "unsupported_payload"
	}
	var out []Segment
	var fields bytes.Buffer
	fields.WriteByte('{')
	partial := ""
	seen := map[string]bool{}
	root.ForEach(func(k, v gjson.Result) bool {
		name := k.String()
		if seen[name] {
			partial = "unsupported_payload"
			return false
		}
		seen[name] = true
		switch name {
		case "messages", "contents", "input":
			if v.IsArray() {
				parts, reason := conversationTurns(v)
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
		case "system", "systemInstruction", "system_instruction", "instructions", "prompt", "negative_prompt", "query", "text", "content", "metadata":
		default:
			return true
		}
		if name == "metadata" && len(v.Raw) > 32768 {
			return true
		}
		if len(v.Raw) > 1<<20 && v.Type == gjson.String {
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

func conversationTurns(messages gjson.Result) ([]Segment, string) {
	var system, history, latest []Segment
	var systemIssue, latestIssue string
	messages.ForEach(func(_, message gjson.Result) bool {
		role := message.Get("role").String()
		kind := message.Get("type").String()
		source := "history"
		switch role {
		case "developer", "system":
			source = "system"
		case "tool", "function":
			source = "tool"
		case "user":
			source = "current"
		case "":
			switch kind {
			case "", "message", "input_text", "input_image", "input_file":
				source = "current"
			case "function_call", "function_call_output", "custom_tool_call", "custom_tool_call_output", "tool_result":
				source = "tool"
			}
		}
		// A tool continuation may quote the entire prior turn. Retain that
		// turn for context only, even if this result has no text or is too big.
		if source == "tool" || (source == "current" && (role != "" || kind == "message" || kind == "" && message.IsObject())) {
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
		if len(latest)+len(system) > 4096 {
			systemIssue = "text_limit"
			return false
		}
		return true
	})
	if latestIssue == "" {
		latestIssue = systemIssue
	}
	return append(append(system, history...), latest...), latestIssue
}

func conversationParts(v gjson.Result, source string, depth int) ([]Segment, string) {
	if depth > 12 {
		return nil, "nested_content_limit"
	}
	if source == "tool" && len(v.Raw) > 32768 {
		return nil, ""
	}
	if v.Type == gjson.String {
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
	v.ForEach(func(key, value gjson.Result) bool {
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
			return false
		}
		return true
	})
	if len(out) == 0 && partial == "" && source == "current" && v.IsObject() && kind != "message" && kind != "" {
		partial = "binary_or_unknown_content"
	}
	return out, partial
}
