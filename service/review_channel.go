package service

import (
	"context"
	"net/url"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

// ReviewChannelChoice contains only display fields for review model selection.
type ReviewChannelChoice struct {
	ID     int    `json:"id"`
	Name   string `json:"name"`
	Type   int    `json:"type"`
	Models string `json:"models"`
}

func ReviewChannelChoices(ctx context.Context) ([]ReviewChannelChoice, error) {
	rows := []ReviewChannelChoice{}
	err := model.DB.WithContext(ctx).Model(&model.Channel{}).Select("id", "name", "type", "models").Where("status = ?", common.ChannelStatusEnabled).Order("id ASC").Find(&rows).Error
	return rows, err
}

func reviewChannel(ctx context.Context, channelID, channelType int, reviewerModel string, businessID int, businessBase string) (*model.Channel, string, string, string) {
	var channel model.Channel
	err := model.DB.WithContext(ctx).Where("id = ?", channelID).Take(&channel).Error
	if err != nil || channel.Status != common.ChannelStatusEnabled || channel.Type != channelType || channel.ChannelInfo.IsMultiKey || strings.TrimSpace(channel.Key) == "" || strings.ContainsAny(channel.Key, "\r\n") {
		return nil, "", "", "reviewer_unavailable"
	}
	if !slices.Contains(channel.GetModels(), reviewerModel) {
		return nil, "", "", "reviewer_unavailable"
	}
	reviewModel := reviewerModel
	if mapping := channel.GetModelMapping(); mapping != "" {
		var models map[string]string
		if common.UnmarshalJsonStr(mapping, &models) != nil {
			return nil, "", "", "reviewer_unavailable"
		}
		if mapped, ok := models[reviewModel]; ok {
			if strings.TrimSpace(mapped) == "" {
				return nil, "", "", "reviewer_unavailable"
			}
			reviewModel = mapped
		}
	}
	base := strings.TrimRight(channel.GetBaseURL(), "/")
	parsed, err := url.Parse(base)
	if err != nil || parsed.Host == "" || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" || (parsed.Scheme != "https" && parsed.Scheme != "http") {
		return nil, "", "", "reviewer_unavailable"
	}
	// Even separate channel IDs must not send review prompts to the business
	// provider's hostname. Unknown routing is reviewed once the channel resolves.
	business, _ := url.Parse(businessBase)
	if businessID == channelID || (business != nil && business.Hostname() != "" && strings.EqualFold(strings.TrimSuffix(business.Hostname(), "."), strings.TrimSuffix(parsed.Hostname(), "."))) {
		return nil, "", "", "reviewer_not_independent"
	}
	return &channel, reviewModel, base, ""
}
