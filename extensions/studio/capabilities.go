package studio

import (
	"slices"

	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
)

// Use known request formats. For other models, omit optional parameters so the
// upstream picks its own defaults. Existing custom profiles take precedence.
func automaticProfile(name, kind string, channels []*model.Channel, videoBindings []jsplugin.ProtocolBinding) Profile {
	profile := Profile{Model: name, Kind: kind, Automatic: true, MaxImages: 1}
	switch kind {
	case "image":
		switch name {
		case "gpt-image-1", "gpt-image-1-mini", "gpt-image-1.5", "gpt-image-2", "gpt-image-2-2026-04-21",
			"gpt-image-2.5-sunburst", "gpt-image-2.5-sunburst-2026-09-08", "gpt-image-2.5-flare", "gpt-image-2.5-flare-2026-09-08",
			"gpt-image-2.6-sunburst", "gpt-image-2.6-flare", "chatgpt-image-latest":
			profile.Sizes = []string{"1024x1024", "1536x1024", "1024x1536"}
			profile.Qualities = []string{"low", "medium", "high"}
			profile.MaxImages, profile.References = 4, 4
		}
		switch name {
		case "gpt-image-2", "gpt-image-2-2026-04-21",
			"gpt-image-2.5-sunburst", "gpt-image-2.5-sunburst-2026-09-08", "gpt-image-2.5-flare", "gpt-image-2.5-flare-2026-09-08":
			profile.Sizes = append(profile.Sizes, "1536x864", "864x1536", "2048x2048", "2048x1152", "1152x2048")
			if name != "gpt-image-2" && name != "gpt-image-2-2026-04-21" {
				profile.Qualities = append(profile.Qualities, "xhigh", "max")
			}
		}
	case "video":
		if len(videoBindings) != 1 || !slices.ContainsFunc(channels, func(channel *model.Channel) bool {
			return channelBindsTask(channel, videoBindings[0])
		}) {
			break
		}
		switch binding := videoBindings[0]; binding.Plugin.Meta.Key {
		case "sora":
			profile.Sizes = []string{"1280x720", "720x1280"}
			if binding.Model == "sora-2-pro" {
				profile.Sizes = append(profile.Sizes, "1792x1024", "1024x1792")
			}
			profile.Seconds = []string{"4", "8", "12"}
			profile.References = 1
			profile.VideoModes = []string{"text", "image"}
		case "xai":
			profile.Sizes = []string{"1280x720", "720x1280", "720x720", "854x480", "480x854", "480x480"}
			if binding.Model == "grok-imagine-video-1.5" || binding.Model == "grok-imagine-video-1.5-lite" {
				profile.Sizes = append(profile.Sizes, "1920x1080", "1080x1920", "1080x1080")
			}
			profile.Seconds = []string{"5", "8", "10", "15"}
			profile.References = 1
			profile.VideoModes = []string{"text", "image"}
		case "alibaba":
			if binding.Model == "wan2.2-kf2v-flash" {
				// The reference frames determine the output ratio.
				profile.Sizes = []string{"832x480", "1280x720", "1920x1080"}
				profile.Seconds = []string{"5"}
				profile.References = 2
				profile.VideoModes = []string{"frames"}
			}
		}
	case "vision":
		profile.References = 1
	case "speech":
		profile.Voices = []string{"alloy"}
	}
	return profile
}
