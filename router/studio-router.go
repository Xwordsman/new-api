package router

import (
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/extensions/studio"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

func SetStudioRouter(router *gin.Engine) {
	ordinary := func(format types.RelayFormat) []gin.HandlerFunc {
		return []gin.HandlerFunc{middleware.ModelRequestRateLimit(), middleware.Distribute(), func(c *gin.Context) { controller.Relay(c, format) }}
	}
	shared := func(limit gin.HandlerFunc, fallback gin.HandlerFunc) []gin.HandlerFunc {
		return []gin.HandlerFunc{middleware.RouteTaskPluginEndpoint(), limit, middleware.PrepareTaskPluginEndpoint(), middleware.Distribute(), func(c *gin.Context) {
			controller.RelayTaskPluginEndpoint(c, fallback)
		}}
	}
	modelLimit := middleware.ModelRequestRateLimit()
	image := shared(modelLimit, func(c *gin.Context) { controller.Relay(c, types.RelayFormatOpenAIImage) })
	studio.RegisterGeneration(router, map[string][]gin.HandlerFunc{
		"image":     image,
		"edit":      image,
		"text":      ordinary(types.RelayFormatOpenAI),
		"responses": shared(modelLimit, func(c *gin.Context) { controller.Relay(c, types.RelayFormatOpenAIResponses) }),
		"vision":    shared(modelLimit, func(c *gin.Context) { controller.Relay(c, types.RelayFormatOpenAIResponses) }),
		"speech":    ordinary(types.RelayFormatOpenAIAudio),
		"video":     shared(modelLimit, controller.RelayTask),
	}, controller.VideoProxy)
}
