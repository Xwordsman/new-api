package benchmark

import (
	"io"
	"regexp"
	"strings"

	"golang.org/x/net/html"
)

var (
	animationRequested = regexp.MustCompile(`(?i)动画|動畫|动效|動效|滚动|滾動|循环|循環|\b(animat(e|ed|ion|ions|ing)|moving|motion|looping)\b`)
	staticRequested    = regexp.MustCompile(`(?i)无需动画|不要动画|禁止动画|无动画|静态图|\b(no animation|static image)\b`)
	cssMotion          = regexp.MustCompile(`(?i)\banimation(-name)?\s*:\s*[^\s;}]+`)
	scriptMotion       = regexp.MustCompile(`\b(requestAnimationFrame|setInterval|animate)\s*\(`)
	scriptDrawing      = regexp.MustCompile(`\b(createElementNS|insertAdjacentHTML)\s*\(|\.innerHTML\s*=`)
	codeComments       = regexp.MustCompile(`(?s)/\*.*?\*/|//[^\r\n]*`)
	hiddenStyle        = regexp.MustCompile(`(?i)(^|;)\s*(display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(\.0+)?)\s*(!important\s*)?(;|$)`)
)

// Inspect source only. A structurally valid document can still contain just a
// placeholder or omit the requested motion. Do not execute generated scripts.
func evaluateSVG(prompt, output string) evaluation {
	invalid := evaluation{status: "invalid", code: "invalid_svg"}
	tokenizer := html.NewTokenizer(strings.NewReader(output))
	var stack []string
	var codeTag string
	var completed, keyframes, animation, motion, scriptedShapes bool
	var elements, hiddenDepth, shapes int
	for {
		token := tokenizer.Next()
		if token == html.ErrorToken {
			if tokenizer.Err() != io.EOF || !completed || len(stack) != 0 {
				return invalid
			}
			break
		}
		if token == html.TextToken && codeTag != "" {
			code := codeComments.ReplaceAllString(string(tokenizer.Text()), "")
			if codeTag == "script" {
				motion = motion || scriptMotion.MatchString(code)
				scriptedShapes = scriptedShapes || scriptDrawing.MatchString(code)
			} else {
				keyframes = keyframes || strings.Contains(strings.ToLower(code), "@keyframes")
				animation = animation || cssMotion.MatchString(code)
			}
			continue
		}
		if token != html.StartTagToken && token != html.EndTagToken && token != html.SelfClosingTagToken {
			continue
		}
		name, hasAttr := tokenizer.TagName()
		tag := string(name)
		if tag == "script" || tag == "style" {
			codeTag = ""
			if token == html.StartTagToken {
				codeTag = tag
			}
		}
		if len(stack) == 0 {
			if tag != "svg" {
				continue
			}
			if token != html.StartTagToken {
				return invalid
			}
			elements = 0
		}
		if token == html.EndTagToken {
			if tag != stack[len(stack)-1] {
				return invalid
			}
			if hiddenDepth == len(stack) {
				hiddenDepth = 0
			}
			stack = stack[:len(stack)-1]
			if len(stack) == 0 {
				if elements == 0 {
					return invalid
				}
				completed = true
			}
			continue
		}
		if len(stack) > 0 {
			elements++
		}
		if token == html.StartTagToken {
			stack = append(stack, tag)
		}
		if hiddenDepth != 0 {
			continue
		}
		attrs := make(map[string]string)
		for hasAttr {
			key, value, more := tokenizer.TagAttr()
			attrs[string(key)] = strings.TrimSpace(string(value))
			hasAttr = more
		}
		hidden := attrs["display"] == "none" || attrs["visibility"] == "hidden" || attrs["opacity"] == "0" || hiddenStyle.MatchString(attrs["style"])
		switch tag {
		case "defs", "symbol", "clippath", "mask", "pattern", "marker", "metadata", "title", "desc":
			hidden = true
		}
		if hidden {
			if token == html.StartTagToken {
				hiddenDepth = len(stack)
			}
			continue
		}
		animation = animation || cssMotion.MatchString(attrs["style"])
		switch tag {
		case "animate", "animatetransform", "animatemotion":
			motion = motion || (attrs["dur"] != "" && (attrs["values"] != "" || attrs["to"] != "" || attrs["by"] != "" || attrs["path"] != ""))
		case "path":
			if attrs["d"] != "" {
				shapes++
			}
		case "polygon", "polyline":
			if attrs["points"] != "" {
				shapes++
			}
		case "circle":
			if attrs["r"] != "" && attrs["r"] != "0" {
				shapes++
			}
		case "rect", "ellipse", "line":
			if attrs["width"] != "0" && attrs["height"] != "0" && (attrs["width"] != "" || attrs["rx"] != "" || attrs["x2"] != "" || attrs["y2"] != "") {
				shapes++
			}
		case "use", "image":
			if attrs["href"] != "" || attrs["xlink:href"] != "" {
				shapes++
			}
		}
	}
	grade := evaluation{status: "passed", quality: "normal", reason: "source_ok"}
	wantsMotion := animationRequested.MatchString(prompt) && !staticRequested.MatchString(prompt)
	switch {
	case shapes == 0 && !scriptedShapes:
		grade.quality, grade.reason = "abnormal", "no_graphics"
	case wantsMotion && !motion && !(keyframes && animation):
		grade.quality, grade.reason = "suspected", "missing_motion"
	case wantsMotion && shapes < 3 && !scriptedShapes:
		grade.quality, grade.reason = "suspected", "sparse_graphics"
	}
	return grade
}
