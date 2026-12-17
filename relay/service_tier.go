package relay

import (
	"io"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/requestplugin"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

func finalizeTierAndCheckEgress(c *gin.Context, info *relaycommon.RelayInfo, body []byte) ([]byte, *types.NewAPIError) {
	body, err := info.ApplyOutboundServiceTier(body)
	if err != nil {
		return nil, newConvertRequestFailedError(c, info, err)
	}
	return body, requestplugin.Egress(c, info, body)
}

// A passthrough attempt borrows the original storage. Only a managed group
// needs its own copy, so later retries can still use the original client JSON.
func preparePassThroughBody(c *gin.Context, info *relaycommon.RelayInfo) (common.ReplayableBody, io.Closer, *types.NewAPIError) {
	storage, err := common.GetBodyStorage(c)
	if err != nil {
		return nil, nil, types.NewErrorWithStatusCode(err, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
	}
	var closer io.Closer
	if info.SelectedServiceTier().Managed {
		data, err := storage.Bytes()
		if err != nil {
			return nil, nil, types.NewError(err, types.ErrorCodeReadRequestBodyFailed, types.ErrOptionWithSkipRetry())
		}
		data, err = info.ApplyOutboundServiceTier(data)
		if err != nil {
			return nil, nil, newConvertRequestFailedError(c, info, err)
		}
		storage, err = common.CreateBodyStorage(data)
		if err != nil {
			return nil, nil, newConvertRequestFailedError(c, info, err)
		}
		closer = storage
	}
	if apiErr := requestplugin.PassThrough(c, info, storage); apiErr != nil {
		if closer != nil {
			closer.Close()
		}
		return nil, nil, apiErr
	}
	if common.DebugEnabled && info.RelayFormat == types.RelayFormatOpenAI {
		if data, err := storage.Bytes(); err == nil {
			logger.LogDebug(c, "requestBody: %s", data)
		}
	}
	body := common.NewReplayableBodyReader(storage)
	if closer == nil {
		closer = io.NopCloser(body)
	}
	return body, closer, nil
}
