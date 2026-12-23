package setting

import (
	"errors"
	"slices"
	"strings"
	"sync/atomic"

	"github.com/QuantumNous/new-api/common"
)

const SmartAutoOption = "SmartAuto"

type SmartAutoSettings struct {
	Enabled        bool     `json:"enabled"`
	Groups         []string `json:"groups"`
	Strategy       string   `json:"strategy"`
	RefreshMinutes int      `json:"refresh_minutes"`
	WindowHours    int      `json:"window_hours"`
	Attempts       int      `json:"attempts"`
	AllowFallback  bool     `json:"allow_fallback"`
	Sticky         bool     `json:"sticky"`
	LogRoutes      bool     `json:"log_routes"`
}

var smartAuto atomic.Pointer[SmartAutoSettings]

// Readers share an immutable snapshot, including the allowlist.
func SmartAuto() SmartAutoSettings {
	if s := smartAuto.Load(); s != nil {
		copy := *s
		copy.Groups = slices.Clone(s.Groups)
		return copy
	}
	return SmartAutoSettings{Groups: []string{}, Strategy: "cost", RefreshMinutes: 5, WindowHours: 24, Attempts: 5, AllowFallback: true, Sticky: true, LogRoutes: true}
}

func SmartAutoJSON() string {
	data, _ := common.Marshal(SmartAuto())
	return string(data)
}

func ValidAutoStrategy(strategy string) bool {
	return strategy == "cost" || strategy == "stability" || strategy == "speed" || strategy == "custom"
}

func ParseSmartAuto(raw string) (SmartAutoSettings, error) {
	var s SmartAutoSettings
	invalid := errors.New("Invalid smart Auto settings")
	if common.UnmarshalJsonStr(raw, &s) != nil || !ValidAutoStrategy(s.Strategy) || s.RefreshMinutes < 1 || s.RefreshMinutes > 60 || s.WindowHours < 1 || s.WindowHours > 168 || s.Attempts < 1 || s.Attempts > 32 || len(s.Groups) > 1024 || s.Enabled && len(s.Groups) == 0 {
		return s, invalid
	}
	for i, g := range s.Groups {
		if g == "" || g == "auto" || strings.TrimSpace(g) != g || slices.Contains(s.Groups[:i], g) {
			return s, invalid
		}
	}
	return s, nil
}

func UpdateSmartAuto(raw string) error {
	s, err := ParseSmartAuto(raw)
	if err == nil {
		smartAuto.Store(&s)
	}
	return err
}
