package newyeartheme

import "github.com/QuantumNous/new-api/common"

const (
	OptionKey      = "NewYearTheme"
	lastUnixSecond = 253402300799 // 9999-12-31 23:59:59 UTC
)

// Schedule uses Unix seconds, with an inclusive start and exclusive end.
type Schedule struct {
	Enabled  bool  `json:"enabled"`
	StartsAt int64 `json:"starts_at"`
	EndsAt   int64 `json:"ends_at"`
}

// Parse exposes only the display schedule to public clients.
func Parse(value string) *Schedule {
	var schedule Schedule
	if value == "" || common.UnmarshalJsonStr(value, &schedule) != nil {
		return nil
	}
	if schedule.StartsAt <= 0 || schedule.EndsAt <= schedule.StartsAt || schedule.EndsAt > lastUnixSecond {
		return nil
	}
	return &schedule
}
