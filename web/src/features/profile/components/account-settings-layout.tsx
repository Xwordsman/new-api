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
import { useNavigate } from '@tanstack/react-router'
import { ShieldCheck, UserCog, UserRound } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout/components/section-page-layout'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAccountSettingsNavigation } from '@/hooks/use-sidebar-config'

interface AccountSettingsLayoutProps {
  activeTab: '/profile' | '/security'
  children: ReactNode
}

export function AccountSettingsLayout({
  activeTab,
  children,
}: AccountSettingsLayoutProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { showProfile, showSecurity } = useAccountSettingsNavigation()
  const tabs = [
    {
      url: '/profile',
      title: t('Profile'),
      icon: UserRound,
      visible: showProfile,
    },
    {
      url: '/security',
      title: t('Security & Access'),
      icon: ShieldCheck,
      visible: showSecurity,
    },
  ] as const

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title
        icon={UserCog}
        eyebrow='ACCOUNT'
        description={
          activeTab === '/profile'
            ? t('Manage your profile, preferences and account details.')
            : t('Manage account security and connected sign-in methods.')
        }
      >
        {t('Account settings')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <Tabs
          className='w-full min-w-0 gap-4 sm:gap-5'
          value={activeTab}
          onValueChange={(url) => {
            if (url === '/profile' || url === '/security') {
              void navigate({ to: url })
            }
          }}
        >
          <div className='border-b'>
            <TabsList
              aria-label={t('Account settings')}
              variant='line'
              className='max-w-full gap-3 px-0 group-data-horizontal/tabs:h-10'
            >
              {tabs.map(
                (tab) =>
                  (tab.visible || tab.url === activeTab) && (
                    <TabsTrigger
                      key={tab.url}
                      value={tab.url}
                      className='after:bg-primary data-active:text-primary dark:data-active:text-primary min-w-0 flex-initial px-2 sm:px-4'
                    >
                      <tab.icon />
                      <span className='truncate'>{tab.title}</span>
                    </TabsTrigger>
                  )
              )}
            </TabsList>
          </div>
          <TabsContent value={activeTab} className='min-w-0'>
            {children}
          </TabsContent>
        </Tabs>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
