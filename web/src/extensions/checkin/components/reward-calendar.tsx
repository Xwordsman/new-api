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
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleX,
  Gift,
} from 'lucide-react'
import { createContext, useContext, type ComponentProps } from 'react'
import { Day } from 'react-day-picker'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  checkinCalendarDate,
  checkinDateKey,
  formatCheckinReward,
} from '../lib/format'
import type { CheckinDashboard, CheckinRecord } from '../types'

const RewardsContext = createContext<Map<string, CheckinRecord>>(new Map())

function RewardDay(props: ComponentProps<typeof Day>) {
  const { t, i18n } = useTranslation()
  const rewards = useContext(RewardsContext)
  const record = rewards.get(checkinDateKey(props.day.date))
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(
    props.day.date
  )
  const { today, missed } = props.modifiers
  const amount = record ? formatCheckinReward(record.quota_awarded, locale) : ''
  let label = date
  if (record) label = t('Check-in on {{date}}: {{amount}}', { date, amount })
  else if (missed) label += ` · ${t('Missed check-in')}`

  return (
    <Day
      {...props}
      aria-label={label}
      title={label}
      aria-current={today ? 'date' : undefined}
    >
      <div
        className={cn(
          'bg-muted/50 relative grid h-12 grid-cols-1 grid-rows-[1.25rem_1rem] place-content-center place-items-center gap-0.5 rounded-lg pt-1 text-sm font-medium tabular-nums @sm/calendar:h-14',
          missed &&
            !record &&
            'text-muted-foreground bg-transparent ring-1 ring-inset ring-border',
          record && 'bg-primary/10 text-accent-foreground',
          today &&
            'from-primary bg-linear-to-br to-indigo-600 text-white shadow-sm'
        )}
      >
        <span>{formatNumber(props.day.date.getDate(), locale)}</span>
        {record ? (
          <>
            <Check
              aria-hidden='true'
              className='size-3.5 @sm/calendar:absolute @sm/calendar:end-1 @sm/calendar:top-1 @sm/calendar:size-3'
            />
            <span className='hidden max-w-full truncate text-[10px] @sm/calendar:block @lg/calendar:text-[11px]'>
              {amount}
            </span>
          </>
        ) : (
          today && <Gift className='size-3.5' aria-hidden='true' />
        )}
      </div>
    </Day>
  )
}

function OverviewDay(props: ComponentProps<typeof Day>) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const key = checkinDateKey(props.day.date)
  const { outside, today } = props.modifiers
  const missed = props.modifiers.missed && !today && !outside
  const record = useContext(RewardsContext).get(key)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(
    props.day.date
  )
  let label = date
  if (record) {
    const amount = formatCheckinReward(record.quota_awarded, locale)
    label = t('Check-in on {{date}}: {{amount}}', { date, amount })
  } else if (missed) label += ` · ${t('Missed check-in')}`
  return (
    <Day
      {...props}
      aria-label={label}
      aria-current={today ? 'date' : undefined}
      title={label}
    >
      <div className='flex h-[clamp(3.5rem,9dvh,6rem)] flex-col items-center gap-1 px-1 pt-1.5'>
        <span
          className={cn(
            'grid h-5 min-w-5 place-items-center self-end rounded-full tabular-nums',
            today && 'bg-primary text-primary-foreground font-semibold'
          )}
        >
          {props.day.date.getDate() === 1 && !today ? (
            <span className='text-[10px] whitespace-nowrap sm:text-xs'>
              {new Intl.DateTimeFormat(locale, {
                day: 'numeric',
                month: 'short',
              }).format(props.day.date)}
            </span>
          ) : (
            formatNumber(props.day.date.getDate(), locale)
          )}
        </span>
        {record && (
          <span className='bg-primary/10 text-primary rounded-full p-1.5'>
            <CircleCheck className='size-4 sm:size-5' aria-hidden='true' />
          </span>
        )}
        {!record && missed && (
          <CircleX
            className='text-muted-foreground/50 mt-1.5 size-4 sm:size-5'
            aria-hidden='true'
          />
        )}
      </div>
    </Day>
  )
}

export function RewardCalendar(props: {
  data: CheckinDashboard
  onMonthChange: (month: string) => void
  loading: boolean
  overview?: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const rewards = new Map(
    (props.data.records ?? []).map((record) => [record.checkin_date, record])
  )
  const today = checkinCalendarDate(props.data.today)

  const selected = checkinCalendarDate(props.data.month)
  const monthLabel = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'long',
  }).format(selected)
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' })
  const labels = {
    labelPrevious: () => t('Previous month'),
    labelNext: () => t('Next month'),
    labelGrid: () =>
      props.overview ? t('Check-in calendar') : t('Reward calendar'),
  }
  const jump = (offset: number) => {
    const month = new Date(selected)
    month.setMonth(month.getMonth() + offset)
    props.onMonthChange(checkinDateKey(month).slice(0, 7))
  }
  const calendar = (
    <RewardsContext value={rewards}>
      <Calendar
        className='w-full bg-transparent p-0 [--cell-size:--spacing(9)]'
        month={selected}
        today={today}
        endMonth={props.overview ? undefined : today}
        startMonth={new Date(1970, 0, 1)}
        disableNavigation={props.loading}
        showOutsideDays={!!props.overview}
        fixedWeeks={props.overview}
        hideNavigation={props.overview}
        modifiers={{ missed: { before: today } }}
        onMonthChange={(month) =>
          props.onMonthChange(checkinDateKey(month).slice(0, 7))
        }
        formatters={{
          formatCaption: () => (props.overview ? '' : monthLabel),
          formatWeekdayName: (date) => weekday.format(date),
        }}
        labels={labels}
        classNames={
          props.overview
            ? {
                month_caption: 'hidden',
                month_grid: 'w-full table-fixed border-collapse text-xs',
                weekdays: 'bg-muted/80',
                weekday: 'py-2 font-medium',
                week: 'border-t',
                day: 'border-r last:border-r-0 align-top',
                today: 'text-primary',
                outside: 'text-muted-foreground/70 bg-muted/45',
              }
            : {
                caption_label: 'text-base font-semibold tabular-nums',
                weekdays: 'grid grid-cols-7 gap-1.5',
                week: 'mt-1.5 grid grid-cols-7 gap-1.5',
                day: 'relative min-w-0 text-center',
                today: '',
              }
        }
        components={{ Day: props.overview ? OverviewDay : RewardDay }}
      />
    </RewardsContext>
  )
  if (props.overview) {
    const currentMonth = props.data.today.slice(0, 7)
    return (
      <div aria-busy={props.loading}>
        <div className='bg-muted/50 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border-b px-2 py-2.5 text-xs sm:px-4'>
          <div className='space-y-1.5'>
            <div className='flex items-center gap-1.5'>
              <Button
                variant='outline'
                size='icon-sm'
                className='rounded-full'
                aria-label={labels.labelPrevious()}
                disabled={props.loading || props.data.month <= '1970-01'}
                onClick={() => jump(-1)}
              >
                <ChevronLeft />
              </Button>
              <span
                aria-live='polite'
                className='bg-background flex items-center gap-1 rounded-full border px-2.5 py-1 font-medium shadow-xs'
              >
                <CalendarDays className='size-3.5' />
                {monthLabel}
              </span>
              <Button
                variant='outline'
                size='icon-sm'
                className='rounded-full'
                aria-label={labels.labelNext()}
                disabled={props.loading || props.data.month >= currentMonth}
                onClick={() => jump(1)}
              >
                <ChevronRight />
              </Button>
            </div>
            <Button
              className='rounded-full px-3'
              size='xs'
              onClick={() => props.onMonthChange(currentMonth)}
            >
              {t('Today')}
            </Button>
          </div>
          <div className='text-muted-foreground ml-auto space-y-1.5 text-right tabular-nums'>
            <p>
              {t('Check-ins this month')}{' '}
              <b className='text-foreground font-medium'>
                {t('{{count}} days', {
                  count: props.data.stats.month_checkins,
                })}
              </b>
            </p>
            <p>
              {t('Total earned')}{' '}
              <b className='text-foreground font-mono'>
                {formatCheckinReward(props.data.stats.total_quota, locale)}
              </b>
            </p>
          </div>
        </div>
        <div className='overflow-hidden rounded-2xl border sm:mx-3'>
          {calendar}
        </div>
      </div>
    )
  }
  const currentMonth = props.data.today.slice(0, 7)
  return (
    <Card
      role='region'
      aria-label={t('Check-in calendar')}
      data-card-hover='false'
      className='@container/calendar order-last min-w-0 justify-between gap-4 p-4 sm:p-6 @3xl/checkin:order-first'
      aria-busy={props.loading}
    >
      <CardHeader className='flex flex-wrap items-center justify-between gap-2 px-0'>
        <CardTitle className='flex items-center gap-2'>
          <CalendarDays className='text-chart-1 size-5' aria-hidden='true' />
          {t('Check-in calendar')}
        </CardTitle>
        {props.data.month !== currentMonth && (
          <Button
            variant='outline'
            size='sm'
            onClick={() => props.onMonthChange(currentMonth)}
          >
            {t('Today')}
          </Button>
        )}
        <p className='text-muted-foreground text-xs'>
          {t('Check-in time zone: {{timezone}}', {
            timezone: props.data.timezone,
          })}
        </p>
      </CardHeader>
      <CardContent className='min-w-0 px-0'>{calendar}</CardContent>
      <div className='text-muted-foreground flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs'>
        <span className='flex items-center gap-1.5'>
          <Check
            aria-hidden='true'
            className='bg-primary/10 text-accent-foreground size-4 rounded-sm p-0.5'
          />
          {t('Checked in')}
        </span>
        <span className='flex items-center gap-1.5'>
          <span className='bg-primary size-3 rounded-sm' />
          {t('Today')}
        </span>
        <span className='flex items-center gap-1.5'>
          <span className='size-3 rounded-sm border' />
          {t('Missed check-in')}
        </span>
      </div>
    </Card>
  )
}
