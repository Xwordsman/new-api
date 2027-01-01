package controller

import (
	"net/http"
	"time"

	"github.com/QuantumNous/new-api/common"
	benefits "github.com/QuantumNous/new-api/extensions/benefits/policy"
	"github.com/QuantumNous/new-api/extensions/groupdisplay"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/groupdiscount"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

func GetGroups(c *gin.Context) {
	groupNames := make([]string, 0)
	for groupName := range ratio_setting.GetGroupRatioCopy() {
		groupNames = append(groupNames, groupName)
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    setting.OrderGroupNames(groupNames),
	})
}

func GetUserGroups(c *gin.Context) {
	usableGroups := make(map[string]map[string]any)
	userGroup := ""
	// /api/user/groups is public, so anonymous requests have no user id and use the public groups
	userId := c.GetInt("id")
	if userId > 0 {
		userGroup, _ = model.GetUserGroup(userId, false)
	}
	prices := groupdiscount.Default.CaptureForUser(userId, time.Now())
	userUsableGroups := service.GetUserUsableGroups(userGroup)
	for groupName := range ratio_setting.GetGroupRatioCopy() {
		// UserUsableGroups contains the groups that the user can use
		if desc, ok := userUsableGroups[groupName]; ok {
			usableGroups[groupName] = map[string]any{
				"ratio": prices.Resolve(userGroup, groupName).GroupRatio,
				"desc":  desc,
			}
		}
	}
	if _, ok := userUsableGroups["auto"]; ok {
		usableGroups["auto"] = map[string]any{
			"ratio": "auto",
			"desc":  setting.GetUsableGroupDescription("auto"),
		}
	}
	if userId > 0 && model.ManualTrialSignup != nil {
		if ticket, err := benefits.Active(model.DB.WithContext(c.Request.Context()), userId, time.Now().Unix()); err == nil {
			usableGroups[ticket.Route] = map[string]any{"ratio": ticket.Ratio, "desc": "Coupon group", "models": ticket.Models}
		}
	}
	groupNames := make([]string, 0, len(usableGroups))
	for name := range usableGroups {
		groupNames = append(groupNames, name)
	}
	display, _, err := groupdisplay.Read(model.DB.WithContext(c.Request.Context()))
	if err != nil {
		common.SysError("load group appearance: " + err.Error())
		display = groupdisplay.Settings{}
	}
	c.JSON(http.StatusOK, gin.H{
		"success":     true,
		"message":     "",
		"data":        usableGroups,
		"group_order": setting.OrderGroupNames(groupNames),
		"display":     display.Visible(groupNames),
	})
}
