package newyeartheme

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestPublicSchedule(t *testing.T) {
	for _, raw := range []string{
		"", "{", "{}", `{"enabled":true,"ends_at":10}`,
		`{"enabled":true,"starts_at":10,"ends_at":10}`,
		`{"enabled":true,"starts_at":10,"ends_at":9}`,
		`{"enabled":true,"starts_at":10,"ends_at":9223372036854775807}`,
	} {
		assert.Nil(t, Parse(raw))
	}

	schedule := Parse(`{"enabled":false,"starts_at":10,"ends_at":20,"private_note":"internal"}`)
	require.NotNil(t, schedule)
	public, err := common.Marshal(schedule)
	require.NoError(t, err)
	assert.JSONEq(t, `{"enabled":false,"starts_at":10,"ends_at":20}`, string(public))
	assert.Equal(t, &Schedule{Enabled: true, StartsAt: 10, EndsAt: 20},
		Parse(`{"enabled":true,"starts_at":10,"ends_at":20}`))
}
