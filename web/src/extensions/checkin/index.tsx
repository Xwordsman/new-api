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
import { useQueryClient } from '@tanstack/react-query'
import { CalendarCheck, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { useIsAdmin } from '@/hooks/use-admin'
import { useAuthStore } from '@/stores/auth-store'

import { CHECKIN_QUERY_KEY } from './api'
import { CheckinEligibility } from './components/checkin-eligibility'
import { CheckinHistory } from './components/checkin-history'
import { CheckinRules } from './components/checkin-rules'
import { RewardCalendar } from './components/reward-calendar'
import { useCheckin, useCheckinDashboard } from './use-checkin'

export function CheckinPage() {
  const userId = useAuthStore((state) => state.auth.user?.id)
  return <AccountCheckin key={userId} />
}

function AccountCheckin() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const isAdmin = useIsAdmin()
  const {
    dashboard,
    data,
    pending,
    claiming,
    onClaim,
    verification,
    rewardDescription,
  } = useCheckin()
  const [month, setMonth] = useState<string>()
  const history = useCheckinDashboard(month, 'history')
  const calendar = month ? history.data : data

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title
        icon={CalendarCheck}
        eyebrow='DAILY CHECK-IN'
        description={data?.enabled ? rewardDescription : undefined}
      >
        {t('Daily Check-in')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Button
          variant='outline'
          size='sm'
          disabled={pending || history.isFetching}
          onClick={() =>
            void client.invalidateQueries({ queryKey: CHECKIN_QUERY_KEY })
          }
        >
          <RefreshCw aria-hidden='true' />
          {t('Refresh')}
        </Button>
        {data?.enabled && <CheckinRules data={data} />}
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <div className='@container/checkin space-y-5 pb-6'>
          {dashboard.isPending && <LoadingState />}
          {dashboard.isError && !data && (
            <ErrorState onRetry={() => void dashboard.refetch()} />
          )}
          {data && !data.enabled && (
            <EmptyState
              icon={CalendarCheck}
              title={t('Check-in is currently unavailable')}
              description={t(
                'The administrator has paused daily check-ins. Your previous rewards remain in your wallet.'
              )}
            />
          )}
          {data?.enabled && (
            <>
              <div className='grid gap-5 @3xl/checkin:grid-cols-2'>
                <CheckinEligibility
                  data={data}
                  pending={pending}
                  claiming={claiming}
                  onClaim={onClaim}
                />
                {calendar && (
                  <RewardCalendar
                    data={calendar}
                    onMonthChange={(next) =>
                      setMonth(next === data.month ? undefined : next)
                    }
                    loading={month ? history.isFetching : dashboard.isFetching}
                  />
                )}
                {!calendar && history.isError && (
                  <ErrorState
                    onRetry={() => void history.refetch()}
                    action={
                      <Button
                        variant='outline'
                        onClick={() => setMonth(undefined)}
                      >
                        {t('Today')}
                      </Button>
                    }
                  />
                )}
                {!calendar && history.isPending && <LoadingState />}
              </div>
              {isAdmin ? (
                <CheckinHistory siteWide data={data} />
              ) : (
                calendar && (
                  <CheckinHistory key={calendar.month} data={calendar} />
                )
              )}
            </>
          )}
        </div>
        {verification}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
