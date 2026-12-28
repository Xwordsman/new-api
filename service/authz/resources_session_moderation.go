package authz

const ResourceModeration = "session_moderation"

var (
	ModerationView     = Permission{Resource: ResourceModeration, Action: "view"}
	ModerationExcerpts = Permission{Resource: ResourceModeration, Action: "view_excerpts"}
	ModerationUnblock  = Permission{Resource: ResourceModeration, Action: "unblock"}
)

func init() {
	RegisterResource(ResourceDefinition{Resource: ResourceModeration, LabelKey: "Session moderation", Actions: []ActionDefinition{
		{Action: ModerationView.Action, LabelKey: "Moderation records", DescriptionKey: "View enforced moderation events and active restrictions."},
		{Action: ModerationExcerpts.Action, LabelKey: "View excerpts", DescriptionKey: "Read saved excerpts and evidence for visible events."},
		{Action: ModerationUnblock.Action, LabelKey: "Release", DescriptionKey: "Release active session and API key restrictions."},
	}})
}
