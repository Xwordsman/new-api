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
import { Grid2X2 } from 'lucide-react'
import { memo, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { OverviewUsageDashboard } from '../../hooks/use-overview-usage'
import {
  formatUsage,
  type DailyUsage,
  type UsageMetric,
} from '../../lib/overview-usage'
import { MetricSwitch } from './usage-controls'

const levels = [
  'bg-foreground/[0.07]',
  'bg-primary/20',
  'bg-primary/40',
  'bg-primary/60',
  'bg-primary/80',
  'bg-primary',
]

function dayColor(value: number, max: number) {
  if (value <= 0) return levels[0]
  return levels[Math.ceil(Math.sqrt(value / max) * (levels.length - 1))]
}

function dayLabel(time: number, weekday: Intl.DateTimeFormat) {
  const day = new Date(time)
  const month = String(day.getMonth() + 1).padStart(2, '0')
  const date = String(day.getDate()).padStart(2, '0')
  return `${day.getFullYear()}-${month}-${date} · ${weekday.format(day)}`
}

function DayDetails(props: { day: DailyUsage; today: boolean; color: string }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' })
  const { day } = props
  const items = [
    [t('Total Tokens'), formatNumber(day.token_used, locale)],
    [t('Requests'), formatNumber(day.count, locale)],
    [t('Consume'), formatUsage(day.quota, 'quota', locale)],
    [t('Active models'), formatNumber(day.activeModels, locale)],
    [t('Top model by tokens'), day.topModel || '—'],
  ]
  return (
    <TooltipContent
      role='tooltip'
      sideOffset={8}
      className='bg-popover text-popover-foreground [&>div:last-child]:bg-popover pointer-events-none block w-60 max-w-[90vw] rounded-xl border px-3.5 py-3 shadow-lg'
    >
      <div className='mb-2 flex items-center gap-2 border-b pb-2 font-medium tabular-nums'>
        <span className={cn('size-2.5 rounded-xs', props.color)} />
        {dayLabel(day.start, weekday)}
        {props.today && (
          <span className='bg-primary/10 text-primary ml-auto rounded-full px-1.5 py-0.5 text-[10px]'>
            {t('Today')}
          </span>
        )}
      </div>
      <dl className='space-y-1.5'>
        {items.map(([name, value], i) => (
          <div className='flex justify-between gap-2' key={name}>
            <dt
              className={cn(
                'text-muted-foreground shrink-0',
                i === 0 && 'text-foreground font-medium'
              )}
            >
              {name}
            </dt>
            <dd
              className={cn(
                'min-w-0 text-right font-mono break-all tabular-nums',
                i === 0 && 'text-primary font-semibold'
              )}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </TooltipContent>
  )
}

// Keep the grid mounted while the shared tooltip moves between dates.
const DayGrid = memo(function DayGrid(props: {
  days: DailyUsage[]
  metric: UsageMetric
  max: number
  prefix: string
  touchInput: React.RefObject<boolean>
  onSelect: (index: number) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { days, metric } = props
  const refs = useRef<(HTMLElement | null)[]>([])
  const [tabStop, setTabStop] = useState(days.length - 1)
  const offset = (new Date(days[0].start).getDay() + 6) % 7
  const columns = Math.ceil((offset + days.length) / 7)
  const month = new Intl.DateTimeFormat(locale, { month: 'short' })
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' })
  const gridTemplateColumns = `repeat(${columns},minmax(0,1fr))`
  const ticks = days.flatMap((day, i) => {
    const date = new Date(day.start)
    if (date.getDate() !== 1 && (i !== 0 || date.getDate() > 12)) return []
    const col = Math.floor((offset + i) / 7)
    if (col > columns - 2) return []
    return [
      <span
        key={day.start}
        className='whitespace-nowrap'
        style={{ gridColumn: col + 1, gridRow: 1 }}
      >
        {month.format(date)}
      </span>,
    ]
  })
  return (
    <div
      className='text-muted-foreground mx-auto flex w-full min-w-0 gap-2 text-[10px]'
      style={{ maxWidth: columns * 24 + 34 }}
    >
      <div
        className='grid shrink-0 grid-rows-7 items-center pt-5 pb-0.5 leading-none'
        aria-hidden='true'
      >
        {[0, 2, 4, 6].map((i) => (
          <span key={i} style={{ gridRow: i + 1 }}>
            {weekday.format(new Date(2024, 0, i + 1))}
          </span>
        ))}
      </div>
      <div
        className='min-w-0 flex-1 [scrollbar-width:none] overflow-x-auto'
        dir='rtl'
      >
        <div
          dir='ltr'
          className='mx-auto min-w-(--mobile-width) p-0.5 sm:min-w-(--desktop-width)'
          style={
            {
              '--mobile-width': `${columns * 21 + 4}px`,
              '--desktop-width': `${columns * 11 + 4}px`,
            } as React.CSSProperties
          }
        >
          <div
            aria-hidden='true'
            className='grid h-[18px] gap-[3px]'
            style={{ gridTemplateColumns }}
          >
            {ticks}
          </div>
          <div
            role='group'
            aria-label={t('Usage heatmap')}
            className='grid grid-rows-7 gap-[3px]'
            style={{ gridTemplateColumns }}
          >
            {days.map((day, i) => {
              const row = (offset + i) % 7
              const today = i === days.length - 1
              return (
                <TooltipTrigger
                  type='button'
                  key={day.start}
                  id={props.prefix + i}
                  data-index={i}
                  aria-current={today ? 'date' : undefined}
                  aria-label={[
                    dayLabel(day.start, weekday),
                    formatUsage(day[metric], metric, locale),
                    metric === 'token_used' ? t('Tokens') : '',
                  ]
                    .join(' ')
                    .trim()}
                  delay={0}
                  closeOnClick={false}
                  tabIndex={i === tabStop ? 0 : -1}
                  ref={(element) => {
                    refs.current[i] = element
                  }}
                  onPointerEnter={(event) => {
                    props.touchInput.current = event.pointerType === 'touch'
                  }}
                  onClick={() => props.onSelect(i)}
                  onFocus={() => {
                    setTabStop(i)
                    props.onSelect(i)
                  }}
                  onKeyDown={(event) => {
                    const changes: Record<string, number> = {
                      ArrowRight: 7,
                      ArrowLeft: -7,
                      ArrowUp: -1,
                      ArrowDown: 1,
                    }
                    const step = changes[event.key]
                    if (!step) return
                    event.preventDefault()
                    if (
                      (row === 0 && step === -1) ||
                      (row === 6 && step === 1)
                    ) {
                      return
                    }
                    refs.current[i + step]?.focus()
                  }}
                  style={{
                    gridColumn: Math.floor((offset + i) / 7) + 1,
                    gridRow: row + 1,
                  }}
                  className={cn(
                    'aspect-square w-full min-w-0 cursor-pointer rounded-[3px] outline-none hover:ring-1 hover:ring-foreground/70 focus-visible:ring-2 focus-visible:ring-ring data-popup-open:ring-1 data-popup-open:ring-foreground/70',
                    dayColor(day[metric], props.max),
                    today &&
                      'ring-primary ring-1 ring-offset-1 ring-offset-card'
                  )}
                />
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
})

function UsageCalendar(props: { days: DailyUsage[]; metric: UsageMetric }) {
  const prefix = useId()
  const touchInput = useRef(false)
  const [selected, setSelected] = useState<number | null>(null)
  const max = Math.max(...props.days.map((day) => day[props.metric]))
  const current = selected === null ? undefined : props.days[selected]
  return (
    <Tooltip
      open={!!current}
      triggerId={selected === null ? null : prefix + selected}
      disableHoverablePopup
      onOpenChange={(open, details) => {
        // Touch browsers can fire a synthetic mouseleave immediately after a tap.
        if (!open && touchInput.current && details.reason === 'trigger-hover') {
          return
        }
        const index = details.trigger?.getAttribute('data-index')
        setSelected(open && index != null ? Number(index) : null)
      }}
    >
      <DayGrid
        {...props}
        touchInput={touchInput}
        max={max}
        prefix={prefix}
        onSelect={setSelected}
      />
      {current && (
        <DayDetails
          day={current}
          today={selected === props.days.length - 1}
          color={dayColor(current[props.metric], max)}
        />
      )}
    </Tooltip>
  )
}

export function ActivityHeatmap({
  dashboard,
}: {
  dashboard: OverviewUsageDashboard
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const {
    usage,
    maxDays,
    historyDays,
    setHistory,
    heatmapHistory: history,
  } = dashboard
  const [metric, setMetric] = useState<UsageMetric>('token_used')
  const ranges = [
    ...new Set([30, 90, 365].map((days) => Math.min(days, maxDays))),
  ]
  const stats = [
    [t('Total Tokens'), formatNumber(usage.history.token_used, locale)],
    [t('Requests'), formatNumber(usage.history.count, locale)],
    [t('Total consumed'), formatUsage(usage.history.quota, 'quota', locale)],
    [t('Active days'), t('{{count}} days', { count: usage.activeDays })],
    [
      `${t('Current streak')} / ${t('Longest streak')}`,
      `${formatNumber(usage.streak, locale)} / ${formatNumber(usage.longest, locale)}`,
    ],
  ] as const
  return (
    <Card
      data-card-hover='false'
      className='@container min-w-0 justify-between gap-3 rounded-2xl px-4 sm:px-5'
    >
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h2 className='flex items-center gap-2 font-semibold'>
          <Grid2X2 className='text-primary size-4' />
          {t('Usage heatmap')}
        </h2>
        <NativeSelect
          size='sm'
          aria-label={t('Heatmap range')}
          value={historyDays}
          onChange={(event) => setHistory(Number(event.target.value))}
        >
          {ranges.map((days) => (
            <NativeSelectOption key={days} value={days}>
              {formatNumber(days, locale)} {t('days')}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      {history.isPending && <Skeleton className='h-40' />}
      {history.isError && (
        <div
          role='alert'
          className='text-destructive flex items-center gap-2 text-xs'
        >
          {t('Failed to load data')}
          <Button
            size='sm'
            variant='outline'
            onClick={() => void history.refetch()}
          >
            {t('Retry')}
          </Button>
        </div>
      )}
      {history.data && (
        <>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <MetricSwitch
              label={t('Heatmap metric')}
              value={metric}
              onChange={setMetric}
            />
            <div className='text-muted-foreground flex items-center gap-1 text-[11px]'>
              {t('Less')}
              {levels.map((color) => (
                <span
                  key={color}
                  className={cn('size-2.5 rounded-xs', color)}
                />
              ))}
              {t('More')}
            </div>
          </div>
          <UsageCalendar
            key={usage.daily[0].start}
            days={usage.daily}
            metric={metric}
          />
          <dl
            aria-label={t('Usage heatmap')}
            className='grid grid-cols-2 gap-3 border-t border-dashed pt-3 @min-[36rem]:grid-cols-[1.3fr_0.9fr_1fr_0.8fr_1.2fr]'
          >
            {stats.map(([name, value]) => (
              <div
                key={name}
                className='min-w-0 space-y-1 last:col-span-2 @min-[36rem]:not-first:border-l @min-[36rem]:not-first:border-dashed @min-[36rem]:not-first:pl-3 @min-[36rem]:last:col-span-1'
              >
                <dt className='text-muted-foreground text-xs'>{name}</dt>
                <dd className='text-sm font-semibold [overflow-wrap:anywhere] tabular-nums'>
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </Card>
  )
}
