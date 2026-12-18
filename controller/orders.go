package controller

import (
	"errors"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

func GetOrderOverview(c *gin.Context) {
	overview, err := model.GetOrderOverview(c.Request.Context(), c.Query("start"), c.Query("end"), time.Now())
	if errors.Is(err, model.ErrOrderFilter) {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, overview)
}

func GetOrders(c *gin.Context) {
	var filter model.OrderFilter
	if err := c.ShouldBindQuery(&filter); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	orders, err := model.GetOrders(c.Request.Context(), filter)
	if errors.Is(err, model.ErrOrderFilter) {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, orders)
}
