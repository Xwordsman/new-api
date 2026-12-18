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
import { CalendarDays, Check, Gift, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { CheckinActivity } from '@/extensions/checkin/components/checkin-activity'
import { RewardCalendar } from '@/extensions/checkin/components/reward-calendar'
import {
  checkinCalendarDate,
  checkinDateKey,
} from '@/extensions/checkin/lib/format'
import type { CheckinDashboard } from '@/extensions/checkin/types'
import {
  useCheckin,
  useCheckinDashboard,
} from '@/extensions/checkin/use-checkin'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

function CheckinWeek({ data }: { data: CheckinDashboard }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const today = checkinCalendarDate(data.today)
  const dates = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(today)
    date.setDate(today.getDate() + i - 3)
    return date
  })
  const firstMonth = checkinDateKey(dates[0]).slice(0, 7)
  const previous = useCheckinDashboard(
    firstMonth === data.month ? undefined : firstMonth,
    'history'
  )
  const checked = new Set(data.records?.map((record) => record.checkin_date))
  previous.data?.records?.forEach((record) => checked.add(record.checkin_date))
  if (data.checked_in_today) checked.add(data.today)
  return (
    <div className='grid grid-cols-7 gap-1.5'>
      {dates.map((date) => {
        const key = checkinDateKey(date)
        const done = checked.has(key)
        const current = key === data.today
        return (
          <div
            key={key}
            className={cn(
              'bg-background/70 text-muted-foreground flex h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-lg border text-[11px] tabular-nums',
              done && 'bg-primary/10 border-primary/20 text-primary',
              current && 'bg-background border-primary text-primary shadow-xs'
            )}
          >
            <time dateTime={key} aria-current={current ? 'date' : undefined}>
              {current ? t('Today') : formatNumber(date.getDate(), locale)}
            </time>
            <span className='grid size-3.5 place-items-center'>
              {done ? (
                <Check aria-label={t('Checked in')} className='size-3.5' />
              ) : (
                <span className='size-1.5 rounded-full bg-current opacity-30' />
              )}
            </span>
          </div>
        )
      })}
    </div>
  )
}

function CheckinCalendarDialog({ data }: { data: CheckinDashboard }) {
  const { t } = useTranslation()
  const [month, setMonth] = useState<string>()
  const history = useCheckinDashboard(month, 'history')
  const calendar = month ? history.data : data
  return (
    <Dialog
      title={t('Check-in calendar')}
      trigger={
        <Button variant='link' size='sm' className='h-7 px-0 text-xs'>
          <CalendarDays data-icon='inline-start' />
          {t('Check-in calendar')}
        </Button>
      }
      onOpenChange={(open) => {
        if (!open) setMonth(undefined)
      }}
      contentClassName='gap-2 sm:max-w-lg'
    >
      {calendar ? (
        <RewardCalendar
          data={calendar}
          overview
          loading={!!month && history.isFetching}
          onMonthChange={(value) =>
            setMonth(value === data.month ? undefined : value)
          }
        />
      ) : null}
      {!calendar && history.isError && (
        <div
          className='flex items-center justify-center gap-2 py-8'
          role='alert'
        >
          {t('Failed to load data')}
          <Button variant='outline' onClick={() => void history.refetch()}>
            {t('Retry')}
          </Button>
        </div>
      )}
      {!calendar && history.isPending && (
        <Skeleton className='h-[min(70dvh,40rem)]' />
      )}
    </Dialog>
  )
}

export function CheckinSummary() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { data, pending, onClaim, verification, dashboard, rewardDescription } =
    useCheckin({ confirm: true })
  if (dashboard.isError && !data) {
    return (
      <Card className='items-center justify-center'>
        <p>{t('Failed to load data')}</p>
        <Button variant='outline' onClick={() => void dashboard.refetch()}>
          {t('Retry')}
        </Button>
      </Card>
    )
  }
  if (!data?.enabled) return null
  const reason = data.claim_reason || data.eligibility.reason
  let label = t('Check in now')
  if (data.checked_in_today) label = t('Checked in')
  else if (pending) label = t('Checking in...')
  return (
    <Card
      data-card-hover='false'
      className='from-primary/[0.045] min-w-0 justify-between gap-5 rounded-2xl bg-linear-to-br to-transparent to-60% px-4 sm:px-5'
    >
      <div className='flex flex-wrap items-center justify-between gap-x-2'>
        <h2 className='flex items-center gap-2 font-semibold'>
          <Gift className='text-primary size-4' />
          {t('Daily Check-in')}
        </h2>
        <div className='flex items-center gap-1'>
          {data.rules.activity?.enabled && !data.checked_in_today && (
            <Button
              variant='ghost'
              size='icon-sm'
              aria-label={t('Refresh')}
              disabled={dashboard.isFetching}
              onClick={() => void dashboard.refetch()}
            >
              <RefreshCw aria-hidden='true' />
            </Button>
          )}
          <CheckinCalendarDialog data={data} />
        </div>
      </div>
      <div className='flex justify-between gap-2'>
        <div>
          <p className='text-muted-foreground text-xs'>
            {t('Check-ins this month')}
          </p>
          <p className='mt-1 text-2xl font-semibold tabular-nums'>
            {t('{{count}} days', { count: data.stats.month_checkins })}
          </p>
        </div>
        <div className='text-right'>
          <p className='text-muted-foreground text-xs'>
            {t('Rewards this month')}
          </p>
          <p className='text-primary mt-1 font-mono text-2xl font-semibold break-all tabular-nums'>
            {formatQuotaWithCurrency(data.stats.month_quota, {
              locale,
              abbreviate: false,
              digitsSmall: 4,
              digitsLarge: 4,
            })}
          </p>
        </div>
      </div>
      <CheckinWeek data={data} />
      <CheckinActivity data={data} />
      <div className='space-y-2.5'>
        <Button
          className='h-10 w-full rounded-xl disabled:opacity-70'
          disabled={!data.claimable || data.checked_in_today || pending}
          onClick={onClaim}
        >
          {data.checked_in_today ? <Check /> : <Gift />}
          {label}
        </Button>
        <p className='text-muted-foreground text-center text-xs'>
          {!data.claimable && !data.checked_in_today && reason
            ? t(reason)
            : rewardDescription}
        </p>
      </div>
      {verification}
    </Card>
  )
}
