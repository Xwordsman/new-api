package extensions

import (
	"errors"
	"fmt"

	"github.com/QuantumNous/new-api/extensions/benchmark"
	"github.com/QuantumNous/new-api/extensions/benefits"
	"github.com/QuantumNous/new-api/extensions/channelmonitor"
	"github.com/QuantumNous/new-api/extensions/checkin"
	"github.com/QuantumNous/new-api/extensions/concurrency"
	documentation "github.com/QuantumNous/new-api/extensions/documentation"
	"github.com/QuantumNous/new-api/extensions/emailtemplate"
	"github.com/QuantumNous/new-api/extensions/events"
	"github.com/QuantumNous/new-api/extensions/groupdisplay"
	"github.com/QuantumNous/new-api/extensions/grouppricing"
	"github.com/QuantumNous/new-api/extensions/invitation"
	"github.com/QuantumNous/new-api/extensions/keypricing"
	keypricepolicy "github.com/QuantumNous/new-api/extensions/keypricing/policy"
	"github.com/QuantumNous/new-api/extensions/leaderboard"
	"github.com/QuantumNous/new-api/extensions/luckydraw"
	"github.com/QuantumNous/new-api/extensions/oauthreward"
	"github.com/QuantumNous/new-api/extensions/redemptionshop"
	"github.com/QuantumNous/new-api/extensions/referral"
	"github.com/QuantumNous/new-api/extensions/referral/ledger"
	"github.com/QuantumNous/new-api/extensions/registrationrisk"
	"github.com/QuantumNous/new-api/extensions/requestprotection"
	requestpolicy "github.com/QuantumNous/new-api/extensions/requestprotection/policy"
	"github.com/QuantumNous/new-api/extensions/sessionmoderation"
	moderationengine "github.com/QuantumNous/new-api/extensions/sessionmoderation/engine"
	"github.com/QuantumNous/new-api/extensions/studio"
	"github.com/QuantumNous/new-api/extensions/tickets"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// Migrate runs database migrations owned by compile-time extensions.
func Migrate(db *gorm.DB) error {
	if err := benefits.Migrate(db); err != nil {
		return err
	}
	if err := grouppricing.Migrate(db); err != nil {
		return err
	}
	if err := requestpolicy.Migrate(db); err != nil {
		return err
	}
	if err := moderationengine.Migrate(db); err != nil {
		return err
	}
	if err := keypricepolicy.Migrate(db); err != nil {
		return err
	}
	if err := invitation.Migrate(db); err != nil {
		return err
	}
	if err := referral.Migrate(db); err != nil {
		return err
	}
	if err := checkin.Migrate(db); err != nil {
		return err
	}
	if err := luckydraw.Migrate(db); err != nil {
		return err
	}
	if err := benchmark.Migrate(db); err != nil {
		return err
	}
	if err := channelmonitor.Migrate(db); err != nil {
		return err
	}
	if err := tickets.Migrate(db); err != nil {
		return err
	}
	if err := leaderboard.Migrate(db); err != nil {
		return err
	}
	if err := documentation.Migrate(db); err != nil {
		return err
	}
	if err := registrationrisk.Migrate(db); err != nil {
		return err
	}
	if err := oauthreward.Migrate(db); err != nil {
		return err
	}
	return studio.Migrate(db)
}

func Initialize(db *gorm.DB) {
	emailtemplate.Initialize()
	service.InstallRequestProtection()
	service.InstallSessionModeration()
	service.InstallKeyPriceProtection()
	referral.Initialize(db)
	benefits.Initialize()
	checkin.Initialize(db)
	luckydraw.Initialize()
	registrationrisk.Initialize(db)
	leaderboard.Initialize(db)
}

// RegisterRoutes mounts routes owned by compile-time extensions.
func RegisterRoutes(apiRouter *gin.RouterGroup) {
	groupdisplay.RegisterRoutes(apiRouter)
	grouppricing.RegisterRoutes(apiRouter)
	benefits.RegisterRoutes(apiRouter)
	redemptionshop.RegisterRoutes(apiRouter)
	events.RegisterRoutes(apiRouter)
	documentation.RegisterRoutes(apiRouter)
	concurrency.RegisterRoutes(apiRouter)
	emailtemplate.RegisterRoutes(apiRouter)
	requestprotection.RegisterRoutes(apiRouter)
	sessionmoderation.RegisterRoutes(apiRouter)
	keypricing.RegisterRoutes(apiRouter)
	benchmark.RegisterRoutes(apiRouter)
	channelmonitor.RegisterRoutes(apiRouter)
	invitation.RegisterRoutes(apiRouter)
	referral.RegisterRoutes(apiRouter)
	checkin.RegisterRoutes(apiRouter)
	luckydraw.RegisterRoutes(apiRouter)
	tickets.RegisterRoutes(apiRouter)
	leaderboard.RegisterRoutes(apiRouter)
	registrationrisk.RegisterRoutes(apiRouter)
	oauthreward.RegisterRoutes(apiRouter)
	studio.RegisterRoutes(apiRouter)
}

// FeatureStatus publishes only the switches needed for console navigation.
// Unavailable settings hide their own entry without hiding healthy features or
// preventing the rest of the public site configuration from loading.
func FeatureStatus(db *gorm.DB) (map[string]bool, error) {
	features := map[string]bool{"benchmark": false}
	var errs []error
	if db != nil {
		enabled, adminOnly, err := benchmark.Visibility(db)
		if err != nil {
			errs = append(errs, fmt.Errorf("benchmark: %w", err))
		} else {
			features["benchmark"] = enabled
			if adminOnly {
				features["benchmark_admin_only"] = true
			}
		}
	}
	for _, feature := range []struct {
		key     string
		enabled func(*gorm.DB) (bool, error)
	}{
		{"channel_monitor", channelmonitor.Enabled},
		{"referrals", referral.Enabled},
		{"benefits", benefits.Enabled},
		{"checkin", checkin.Enabled},
		{"lucky_draw", luckydraw.Enabled},
		{"leaderboard", leaderboard.Enabled},
		{"documentation", documentation.Enabled},
		{"studio", studio.Enabled},
	} {
		features[feature.key] = false
		if db == nil {
			continue
		}
		enabled, err := feature.enabled(db)
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", feature.key, err))
			continue
		}
		features[feature.key] = enabled
	}
	return features, errors.Join(errs...)
}

// ExportDocumentation exposes the public, published catalog for AI clients.
func ExportDocumentation(c *gin.Context) {
	documentation.ExportLLMs(c)
}

func ReferralSignupContext(tx *gorm.DB, ip, agent string) *gorm.DB {
	return ledger.WithSignupContext(tx, ip, agent)
}

func InvitationRegistrationEnabled(db *gorm.DB) (bool, error) {
	return invitation.RegistrationEnabled(db)
}

func ConsumeRegistrationInvitation(tx *gorm.DB, code string) error {
	return invitation.Consume(tx, code)
}

func InvitationErrorMessageKey(err error) string {
	return invitation.ErrorMessageKey(err)
}

func IsInvitationError(err error) bool {
	return invitation.IsCodeError(err)
}
