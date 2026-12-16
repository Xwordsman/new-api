/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import {
  CardStaggerContainer,
  CardStaggerItem,
} from '@/components/page-transition'
import { useStatus } from '@/hooks/use-status'
import { useAuthStore } from '@/stores/auth-store'

import { AccountSettingsLayout } from './components/account-settings-layout'
import { ProfileHeader } from './components/profile-header'
import { ProfileSettingsCard } from './components/profile-settings-card'
import { SidebarModulesCard } from './components/sidebar-modules-card'
import { useProfile } from './hooks'

export function Profile() {
  const { t } = useTranslation()
  const { profile, loading, refreshProfile, fetchProfile } = useProfile()
  const { status } = useStatus()
  const permissions = useAuthStore((s) => s.auth.user?.permissions)

  const canConfigureSidebar = permissions?.sidebar_settings !== false
  // Older cached status payloads lack these fields; the site default is on.
  const quotaRemindEnabled = status?.quota_remind_enabled !== false
  const quotaRemindThreshold = status?.quota_remind_threshold ?? 0

  if (!loading && !profile) {
    return (
      <AccountSettingsLayout activeTab='/profile'>
        <ErrorState
          title={t('Failed to load profile')}
          onRetry={() => void fetchProfile()}
        />
      </AccountSettingsLayout>
    )
  }

  return (
    <AccountSettingsLayout activeTab='/profile'>
      <CardStaggerContainer className='flex w-full flex-col gap-4 sm:gap-5'>
        <CardStaggerItem>
          <ProfileHeader profile={profile} loading={loading} />
        </CardStaggerItem>
        <CardStaggerItem>
          <ProfileSettingsCard
            profile={profile}
            loading={loading}
            onProfileUpdate={refreshProfile}
            quotaRemindEnabled={quotaRemindEnabled}
            quotaRemindThreshold={quotaRemindThreshold}
          />
        </CardStaggerItem>
        {canConfigureSidebar && profile && (
          <CardStaggerItem>
            <SidebarModulesCard
              key={profile.id}
              initialConfig={profile.sidebar_modules}
            />
          </CardStaggerItem>
        )}
      </CardStaggerContainer>
    </AccountSettingsLayout>
  )
}
