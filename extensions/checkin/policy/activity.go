package policy

import (
	"time"

	"gorm.io/gorm"
)

type ActivitySettings struct {
	Enabled         bool `json:"enabled"`
	Requests        bool `json:"requests"`
	Spend           bool `json:"spend"`
	RequireBoth     bool `json:"require_both"`
	MinRequests     int  `json:"min_requests"`
	MinRequestQuota int  `json:"min_request_quota"`
	MinSpendQuota   int  `json:"min_spend_quota"`
}

type ActivityProgress struct {
	Requests   int  `json:"requests"`
	SpendQuota int  `json:"spend_quota"`
	Met        bool `json:"met"`
}

// ActivityReader lets the host read its independently configured usage log.
type ActivityReader func(db *gorm.DB, userID int, start, end int64, minRequestQuota int) (ActivityProgress, error)

func (settings Settings) dailyActivity(db *gorm.DB, read ActivityReader, userID int, now time.Time) (ActivityProgress, error) {
	rules := settings.Activity
	if !settings.Enabled || !rules.Enabled {
		return ActivityProgress{Met: true}, nil
	}
	location, err := time.LoadLocation(settings.Timezone)
	if err != nil {
		return ActivityProgress{}, ErrInvalid
	}
	local := now.In(location)
	start := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, location)
	progress, err := read(db, userID, start.Unix(), now.Unix(), rules.MinRequestQuota)
	if err != nil {
		return ActivityProgress{}, err
	}
	requestsMet := rules.Requests && progress.Requests >= rules.MinRequests
	spendMet := rules.Spend && progress.SpendQuota >= rules.MinSpendQuota
	progress.Met = requestsMet || spendMet
	if rules.Requests && rules.Spend && rules.RequireBoth {
		progress.Met = requestsMet && spendMet
	}
	return progress, nil
}
