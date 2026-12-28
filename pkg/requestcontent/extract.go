package requestcontent

import (
	"io"
	"mime"
	"mime/multipart"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

type Segment struct {
	Source string `json:"source"`
	Text   string `json:"text"`
}
type Input struct {
	ChannelID   int       `json:"channel_id"`
	IP          string    `json:"ip"`
	UserID      int       `json:"user_id"`
	TokenID     int       `json:"token_id"`
	RequestID   string    `json:"request_id"`
	Group       string    `json:"group"`
	Model       string    `json:"model"`
	Protocol    string    `json:"protocol"`
	Segments    []Segment `json:"segments"`
	Uninspected string    `json:"uninspected"`
}

func Read(contentType string, storage common.BodyStorage, maxBodyBytes, maxTextBytes int, in *Input) error {
	return ReadForReview(contentType, storage, maxBodyBytes, maxTextBytes, in, true)
}

// Skip inactive system parts before they can consume the multipart text budget.
func ReadForReview(contentType string, storage common.BodyStorage, maxBodyBytes, maxTextBytes int, in *Input, includeSystem bool) error {
	if storage.Size() > int64(maxBodyBytes) {
		in.Uninspected = "body_limit"
	} else {
		media, params, _ := mime.ParseMediaType(contentType)
		if media == "multipart/form-data" {
			reader, e := storage.NewReader()
			if e != nil {
				return e
			}
			defer reader.Close()
			parts := multipart.NewReader(reader, params["boundary"])
			remaining := int64(maxTextBytes)
			for {
				part, e := parts.NextPart()
				if e == io.EOF {
					break
				}
				if e != nil {
					in.Uninspected = "unsupported_payload"
					break
				}
				if part.FileName() != "" {
					if in.Uninspected == "" {
						in.Uninspected = "binary_media"
					}
					part.Close()
					continue
				}
				var source string
				switch part.FormName() {
				case "prompt", "negative_prompt", "input", "text":
					source = "current"
				case "instructions", "system", "systemInstruction", "system_instruction":
					if !includeSystem {
						part.Close()
						continue
					}
					source = "system"
				default:
					part.Close()
					continue
				}
				text, e := io.ReadAll(io.LimitReader(part, remaining+1))
				part.Close()
				if e != nil {
					return e
				}
				if int64(len(text)) > remaining {
					in.Uninspected = "text_limit"
					break
				}
				remaining -= int64(len(text))
				in.Segments = append(in.Segments, Segment{Source: source, Text: string(text)})
			}
		} else {
			body, e := storage.Bytes()
			if e != nil {
				return e
			}
			if includeSystem {
				in.Segments, in.Uninspected = Extract(body, in.Protocol)
			} else {
				in.Segments, in.Uninspected = ReviewConversation(body, in.Protocol, false)
			}
		}
	}
	return nil
}

// Extract recognizes text-bearing protocol fields only. Unknown fields and
// binary media are never turned into strings (or mistaken for safe text).
func Extract(body []byte, protocol string) ([]Segment, string) {
	var root map[string]any
	if common.Unmarshal(body, &root) != nil {
		return nil, "unsupported_payload"
	}
	segments := []Segment{}
	partial := ""
	for _, key := range []string{"system", "systemInstruction", "system_instruction", "instructions"} {
		if value, ok := root[key]; ok {
			segments, partial = appendContent(segments, "system", value, partial, 0)
		}
	}
	// Each message list has its own latest user turn. An additional input
	// field must not displace the instructions in a different list.
	for _, key := range []string{"messages", "contents", "input"} {
		if messages, ok := root[key].([]any); ok {
			segments, partial = appendMessages(segments, messages, partial)
		} else if key == "input" {
			segments, partial = appendContent(segments, "current", root[key], partial, 0)
		}
	}
	for _, key := range []string{"tools", "functions"} {
		if value, ok := root[key]; ok {
			// Definitions describe tools, including built-in and custom tools. Their
			// schema property names are text, not actual attachment fields.
			segments, partial = appendToolData(segments, "tool", value, partial, true, 0)
		}
	}
	for _, key := range []string{"prompt", "negative_prompt", "query", "text", "content"} {
		if value, ok := root[key]; ok {
			if key == "text" && protocol == "openai_responses" {
				if config, ok := value.(map[string]any); ok {
					// Responses.text describes the output format, not user input.
					// Inspect schema descriptions without treating them as media.
					segments, partial = appendToolData(segments, "tool", config, partial, true, 0)
					continue
				}
			}
			segments, partial = appendContent(segments, "current", value, partial, 0)
		}
	}
	if metadata, ok := root["metadata"].(map[string]any); ok {
		for _, key := range []string{"prompt", "negative_prompt"} {
			if value, ok := metadata[key]; ok {
				segments, partial = appendContent(segments, "current", value, partial, 0)
			}
		}
	}
	for _, key := range []string{"image", "images", "audio", "file", "files", "image_url", "image_urls", "base64", "base64Array", "maskBase64"} {
		if value, ok := root[key]; ok {
			switch value := value.(type) {
			case nil:
				continue
			case string:
				if value == "" {
					continue
				}
			case []any:
				if len(value) == 0 {
					continue
				}
			case map[string]any:
				if len(value) == 0 {
					continue
				}
			}
			if partial == "" {
				partial = "binary_media"
			}
		}
	}
	if len(segments) == 0 && partial == "" {
		partial = "unsupported_payload"
	}
	if protocol == "openai_realtime" {
		partial = "realtime_uninspected"
	}
	return segments, partial
}

func appendMessages(segments []Segment, messages []any, partial string) ([]Segment, string) {
	lastUser := -1
	for i, value := range messages {
		if message, ok := value.(map[string]any); ok {
			role, _ := message["role"].(string)
			kind, _ := message["type"].(string)
			if role == "user" || (role == "" && (kind == "" || kind == "message")) {
				lastUser = i
			}
		}
	}
	for i, value := range messages {
		message, ok := value.(map[string]any)
		if !ok {
			segments, partial = appendContent(segments, "current", value, partial, 0)
			continue
		}
		role, _ := message["role"].(string)
		kind, _ := message["type"].(string)
		source := "history"
		switch role {
		case "system", "developer":
			source = "system"
		case "tool", "function":
			source = "tool"
		default:
			// Standalone input parts belong to the same turn, including text before media.
			if i == lastUser || (role == "" && i > lastUser && kind == "input_text") {
				source = "current"
			}
		}
		if isMediaContent(message) && partial == "" {
			partial = "binary_media"
		}
		if slices.Contains([]string{"function_call", "function_call_output", "custom_tool_call", "custom_tool_call_output", "tool_result"}, kind) {
			source = "tool"
		}
		if content, ok := message["content"]; ok {
			segments, partial = appendContent(segments, source, content, partial, 0)
		}
		if parts, ok := message["parts"]; ok {
			segments, partial = appendContent(segments, source, parts, partial, 0)
		}
		if output, ok := message["output"]; ok {
			segments, partial = appendToolData(segments, "tool", output, partial, false, 0)
		}
		if text, ok := message["text"]; ok {
			segments, partial = appendContent(segments, source, text, partial, 0)
		}
		if calls, ok := message["tool_calls"]; ok {
			segments, partial = appendContent(segments, "tool", calls, partial, 0)
		}
		if call, ok := message["function_call"]; ok {
			segments, partial = appendContent(segments, "tool", call, partial, 0)
		}
		if kind == "function_call" {
			segments, partial = appendToolData(segments, "tool", message["arguments"], partial, false, 0)
		}
		if kind == "custom_tool_call" {
			segments, partial = appendToolData(segments, "tool", message["input"], partial, false, 0)
		}
		if kind == "reasoning" {
			// Summaries are readable history; encrypted provider state is not
			// user-authored text and must not replace the latest user turn.
			segments, partial = appendContent(segments, "history", message["summary"], partial, 0)
		}
	}
	return segments, partial
}

func appendContent(out []Segment, source string, content any, partial string, depth int) ([]Segment, string) {
	if depth > 12 {
		return out, "nested_content_limit"
	}
	switch v := content.(type) {
	case string:
		if v != "" {
			out = append(out, Segment{Source: source, Text: v})
		}
	case []any:
		for _, item := range v {
			out, partial = appendContent(out, source, item, partial, depth+1)
		}
	case map[string]any:
		kind, _ := v["type"].(string)
		media := isMediaContent(v)
		if media && partial == "" {
			partial = "binary_media"
		}
		if kind == "tool_result" || kind == "function_call_output" {
			source = "tool"
		}
		// Claude replays signed thinking blocks in assistant history. Inspect
		// readable thinking, but never turn signatures or redacted state into text.
		textFound := kind == "redacted_thinking" && source == "history"
		if kind == "thinking" {
			if thinking, ok := v["thinking"]; ok {
				out, partial = appendContent(out, source, thinking, partial, depth+1)
				textFound = true
			}
		}
		if kind == "tool_use" || kind == "server_tool_use" {
			out, partial = appendToolData(out, "tool", v["input"], partial, false, depth+1)
			textFound = true
		}
		for _, key := range []string{"text", "content", "parts", "output", "description", "arguments"} {
			if value, ok := v[key]; ok {
				if key == "arguments" || key == "output" {
					out, partial = appendToolData(out, source, value, partial, false, depth+1)
				} else {
					out, partial = appendContent(out, source, value, partial, depth+1)
				}
				textFound = true
			}
		}
		for _, key := range []string{"function", "functionCall", "functionResponse", "tool_calls", "functionDeclarations"} {
			if value, ok := v[key]; ok {
				out, partial = appendContent(out, "tool", value, partial, depth+1)
				textFound = true
			}
		}
		for _, key := range []string{"parameters", "input_schema", "args", "response"} {
			if value, ok := v[key]; ok {
				out, partial = appendToolData(out, "tool", value, partial, key == "parameters" || key == "input_schema", depth+1)
				textFound = true
			}
		}
		// Unknown content takes precedence over a known media attachment.
		if !textFound && !media && (partial == "" || partial == "binary_media") {
			partial = "binary_or_unknown_content"
		}
	case nil:
	default:
		partial = "unsupported_payload"
	}
	return out, partial
}

func isMediaContent(content map[string]any) bool {
	kind, _ := content["type"].(string)
	if slices.Contains([]string{"image", "image_url", "input_image", "audio", "input_audio", "video", "input_video", "file", "input_file", "document"}, kind) {
		return true
	}
	for _, key := range []string{"inline_data", "inlineData", "file_data", "fileData"} {
		if _, ok := content[key].(map[string]any); ok {
			return true
		}
	}
	return false
}

// Tool arguments, output and JSON schemas contain arbitrary keys. Inspect
// their string leaves deterministically without decoding binary attachments.
// Schema definitions (including examples) are metadata, not media instances.
func appendToolData(out []Segment, source string, value any, partial string, schema bool, depth int) ([]Segment, string) {
	if depth > 32 {
		return out, "nested_content_limit"
	}
	switch v := value.(type) {
	case map[string]any:
		if !schema && isMediaContent(v) {
			return appendContent(out, source, v, partial, depth+1)
		}
		keys := make([]string, 0, len(v))
		for key := range v {
			keys = append(keys, key)
		}
		slices.Sort(keys)
		for _, key := range keys {
			out = append(out, Segment{Source: source, Text: key})
			out, partial = appendToolData(out, source, v[key], partial, schema, depth+1)
		}
	case []any:
		for _, item := range v {
			out, partial = appendToolData(out, source, item, partial, schema, depth+1)
		}
	case string:
		metadata, _, dataURL := strings.Cut(strings.TrimSpace(v), ",")
		if !schema && dataURL && strings.HasPrefix(metadata, "data:") && (strings.Contains(metadata, ";base64") || strings.HasPrefix(metadata, "data:image/") || strings.HasPrefix(metadata, "data:audio/") || strings.HasPrefix(metadata, "data:video/")) {
			if partial == "" {
				partial = "binary_media"
			}
			return out, partial
		}
		out = append(out, Segment{Source: source, Text: v})
	}
	return out, partial
}
