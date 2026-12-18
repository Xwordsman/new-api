package model

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	filterdto "github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/groupdiscount"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestChannelValidateSettingsRejectsInvalidHTTPTransport(t *testing.T) {
	tests := []struct {
		name    string
		setting dto.ChannelSettings
		wantErr string
	}{
		{
			name:    "auto with shards is valid",
			setting: dto.ChannelSettings{HTTPProtocol: "auto", HTTP2ConnectionShards: 4},
		},
		{
			name:    "http1 with shards greater than one rejected",
			setting: dto.ChannelSettings{HTTPProtocol: "http1", HTTP2ConnectionShards: 2},
			wantErr: "http2_connection_shards",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			channel := &Channel{}
			channel.SetSetting(tt.setting)
			err := channel.ValidateSettings()
			if tt.wantErr == "" {
				require.NoError(t, err)
				return
			}
			require.Error(t, err)
			assert.Contains(t, err.Error(), tt.wantErr)
		})
	}
}

func TestAdvancedCustomChannelRequiresModelListRouteOnlyWhenUpdateChecksEnabled(t *testing.T) {
	inferenceRoute := dto.AdvancedCustomRoute{
		IncomingPath: "/v1/chat/completions",
		UpstreamPath: "/v1/chat/completions",
		Converter:    "none",
	}

	tests := []struct {
		name          string
		checksEnabled bool
		routes        []dto.AdvancedCustomRoute
		wantErr       string
	}{
		{
			name:   "legacy channel without discovery route remains valid",
			routes: []dto.AdvancedCustomRoute{inferenceRoute},
		},
		{
			name:          "enabled checks require discovery route",
			checksEnabled: true,
			routes:        []dto.AdvancedCustomRoute{inferenceRoute},
			wantErr:       dto.AdvancedCustomModelListPath,
		},
		{
			name:          "enabled checks accept discovery route",
			checksEnabled: true,
			routes: []dto.AdvancedCustomRoute{
				inferenceRoute,
				{
					IncomingPath: dto.AdvancedCustomModelListPath,
					UpstreamPath: dto.AdvancedCustomModelListPath,
					Converter:    "none",
				},
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			channel := &Channel{Type: constant.ChannelTypeAdvancedCustom}
			channel.SetOtherSettings(dto.ChannelOtherSettings{
				UpstreamModelUpdateCheckEnabled: tt.checksEnabled,
				AdvancedCustom: &dto.AdvancedCustomConfig{
					Routes: tt.routes,
				},
			})

			err := channel.ValidateSettings()
			if tt.wantErr == "" {
				require.NoError(t, err)
				return
			}
			require.Error(t, err)
			assert.Contains(t, err.Error(), tt.wantErr)
		})
	}
}

func TestInferencePresetSettingsAndDatabaseRoundTrip(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(filepath.Join(t.TempDir(), "presets.db"))
			case "mysql":
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_MYSQL_DSN is not configured")
				}
				driver = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_POSTGRES_DSN is not configured")
				}
				driver = postgres.Open(dsn)
			}
			db, err := gorm.Open(driver, &gorm.Config{})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
			table := db.Table("inference_preset_channels").Session(&gorm.Session{})
			require.NoError(t, table.AutoMigrate(&Channel{}))
			t.Cleanup(func() { require.NoError(t, db.Migrator().DropTable("inference_preset_channels")) })
			var version string
			if dialect == "sqlite" {
				require.NoError(t, db.Raw("select sqlite_version()").Scan(&version).Error)
			} else {
				require.NoError(t, db.Raw("select version()").Scan(&version).Error)
			}
			t.Logf("%s version: %s", dialect, version)
			t.Run("channel tier pricing", func(t *testing.T) {
				if dialect != "sqlite" && !strings.Contains(os.Getenv("TEST_"+strings.ToUpper(dialect)+"_DSN"), "/tier_test?") {
					t.Skip("dedicated tier_test database required")
				}
				for _, table := range []any{&Channel{}, &Ability{}, &Option{}, &SystemTask{}} {
					require.False(t, db.Migrator().HasTable(table))
				}
				previousOptions := common.OptionMap
				common.OptionMap = map[string]string{}
				t.Cleanup(func() { common.OptionMap = previousOptions })
				previousDB, previousType, previousRuntime := DB, common.MainDatabaseType(), groupdiscount.Default
				DB = db
				common.SetMainDatabaseType(common.DatabaseType(dialect))
				initCol()
				groupdiscount.Default = &groupdiscount.Runtime{}
				previousCache := common.MemoryCacheEnabled
				common.MemoryCacheEnabled = false
				t.Cleanup(func() {
					DB = previousDB
					common.SetMainDatabaseType(previousType)
					initCol()
					groupdiscount.Default = previousRuntime
					common.MemoryCacheEnabled = previousCache
				})
				require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &Option{}, &SystemTask{}))
				defer db.Migrator().DropTable(&Channel{}, &Ability{}, &Option{}, &SystemTask{})
				first := Channel{Type: constant.ChannelTypeOpenAI, Name: "free", Group: "vip,public", Models: "gpt-tier-test", Key: "example", OtherSettings: `{"gpt_acceleration":{"mode":"ultrafast"}}`}
				batch := []Channel{first}
				require.NoError(t, BatchInsertChannels(batch))
				second := first
				second.Name = "paid"
				second.Priority = common.GetPointer(int64(50))
				second.OtherSettings = `{"gpt_acceleration":{"mode":"fast","charge_fast":true}}`
				var conflicts TierPriceConflicts
				require.ErrorAs(t, BatchInsertChannels([]Channel{second}), &conflicts)
				require.Len(t, conflicts, 2)
				var count int64
				require.NoError(t, db.Model(&Channel{}).Count(&count).Error)
				assert.Equal(t, int64(1), count)
				second.OtherSettings = `{"gpt_acceleration":{"mode":"fast","charge_fast":true,"resolutions":{"vip":{"action":"cover","current":{}},"public":{"action":"backup","current":{}}}}}`
				paid := []Channel{second}
				require.NoError(t, BatchInsertChannels(paid))
				require.NoError(t, paid[0].Update())
				selected, err := GetRandomSatisfiedChannel("vip", first.Models, 0, nil)
				require.NoError(t, err)
				require.Equal(t, batch[0].Id, selected.Id)
				selected, err = GetRandomSatisfiedChannel("vip", first.Models, 1, nil)
				require.NoError(t, err)
				require.Equal(t, paid[0].Id, selected.Id)
				paid[0].OtherSettings = `{"gpt_acceleration":{"mode":"fast","charge_fast":true,"resolutions":{"vip":{"action":"replace","current":{}},"public":{"action":"backup","current":{}}}},"custom":42}`
				require.ErrorAs(t, paid[0].Update(), &conflicts)
				require.NoError(t, paid[0].UpdateWithPricing(true, nil))
				assert.NotContains(t, paid[0].OtherSettings, "replace")
				assert.Contains(t, paid[0].OtherSettings, "custom")
				vip, _ := groupdiscount.Default.TierRules().Rule("vip")
				public, _ := groupdiscount.Default.TierRules().Rule("public")
				assert.False(t, vip.FreeFast)
				assert.True(t, public.FreeFast)
				assert.Empty(t, groupdiscount.Default.TierRules().ForChannel("public", first.Models, "fast", paid[0].GetOtherSettings().GPTAcceleration, paid[0].Id).Forwarded)
				// A partial channel edit must check the existing policy against the new group.
				standalone := first
				standalone.Group = "paid-group"
				standalone.OtherSettings = `{"gpt_acceleration":{"mode":"client","charge_fast":true,"charge_ultrafast":true}}`
				primary := []Channel{standalone}
				require.NoError(t, BatchInsertChannels(primary))
				partial := Channel{Id: batch[0].Id, Group: "paid-group"}
				require.ErrorAs(t, partial.Update(), &conflicts)
				require.Len(t, conflicts, 1)
				assert.Equal(t, "paid-group", conflicts[0].Group)
				standby := standalone
				standby.Priority = common.GetPointer(int64(100))
				standby.OtherSettings = `{"gpt_acceleration":{"mode":"ultrafast","resolutions":{"paid-group":{"action":"backup","current":{"charge_fast":true,"charge_ultrafast":true}}}}}`
				backup := []Channel{standby}
				require.NoError(t, BatchInsertChannels(backup))
				for retry, want := range []int{primary[0].Id, backup[0].Id} {
					got, err := GetRandomSatisfiedChannel("paid-group", first.Models, retry, nil)
					require.NoError(t, err)
					require.NotNil(t, got)
					assert.Equal(t, want, got.Id)
				}
			})
			for _, channelType := range []int{constant.ChannelTypeVLLM, constant.ChannelTypeSGLang} {
				t.Run(fmt.Sprint(channelType), func(t *testing.T) {
					channel := &Channel{Type: channelType, Key: "EMPTY", Name: "inference", Status: common.ChannelStatusEnabled}
					require.NoError(t, channel.ValidateSettings())
					require.NotNil(t, channel.GetOtherSettings().AdvancedCustom)
					require.NoError(t, table.Create(channel).Error)
					for range 2 {
						var loaded Channel
						require.NoError(t, table.First(&loaded, channel.Id).Error)
						assert.Equal(t, channelType, loaded.Type)
						assert.Empty(t, loaded.OtherSettings)
						defaults := loaded.GetOtherSettings().AdvancedCustom
						require.NotNil(t, defaults)
						assert.True(t, defaults.SupportsPath("/v1/messages"))
						assert.Empty(t, loaded.OtherSettings, "reading defaults must not rewrite saved settings")
						defaults.Routes[0].UpstreamPath = "/changed-locally"
						assert.Equal(t, "/v1/chat/completions", loaded.GetOtherSettings().AdvancedCustom.Routes[0].UpstreamPath)
					}
					settings := dto.ChannelOtherSettings{AdvancedCustom: &dto.AdvancedCustomConfig{Routes: []dto.AdvancedCustomRoute{{IncomingPath: "/v1/chat/completions", UpstreamPath: "/custom/chat", Models: []string{"allowed"}, Auth: &dto.AdvancedCustomRouteAuth{Type: "none"}}}}}
					channel.SetOtherSettings(settings)
					require.NoError(t, channel.ValidateSettings())
					require.NoError(t, table.Save(channel).Error)
					for range 2 {
						var loaded Channel
						require.NoError(t, table.First(&loaded, channel.Id).Error)
						actual := loaded.GetOtherSettings().AdvancedCustom
						require.Equal(t, common.GetAdvancedCustomPreset(channelType), actual, "named channels must ignore editable advanced_custom overrides")
						assert.Equal(t, channel.OtherSettings, loaded.OtherSettings)
						for _, tc := range []struct {
							path, model string
							allowed     bool
						}{
							{"/v1/chat/completions", "allowed", true},
							{"/v1/chat/completions", "other", true},
							{"/v1/messages", "allowed", true},
							{"/v1/images/generations", "allowed", false},
						} {
							ok, _ := ChannelSatisfiesFilters(&loaded, tc.model, []filterdto.ChannelFilter{{Kind: filterdto.FilterRequestPath, RequestPath: tc.path}})
							assert.Equal(t, tc.allowed, ok)
						}
						endpoints := getPricingEndpointTypesForAbility(AbilityWithChannel{ChannelType: channelType, Ability: Ability{Model: "allowed", ChannelId: loaded.Id}}, map[int]*dto.AdvancedCustomConfig{loaded.Id: actual})
						expectedEndpoints := []constant.EndpointType{constant.EndpointTypeOpenAI, constant.EndpointTypeOpenAIResponse, constant.EndpointTypeAnthropic, constant.EndpointTypeEmbeddings}
						if channelType == constant.ChannelTypeSGLang {
							expectedEndpoints = append(expectedEndpoints, constant.EndpointTypeJinaRerank)
						}
						assert.ElementsMatch(t, expectedEndpoints, endpoints)
					}
				})
			}
		})
	}
}
