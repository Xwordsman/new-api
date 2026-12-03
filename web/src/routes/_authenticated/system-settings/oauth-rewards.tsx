import { createFileRoute } from '@tanstack/react-router'

import { OAuthRewardSettingsPage } from '@/extensions/oauth-rewards/settings-page'

export const Route = createFileRoute(
  '/_authenticated/system-settings/oauth-rewards'
)({
  component: OAuthRewardSettingsPage,
})
