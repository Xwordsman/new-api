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
import { memo, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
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
  type UsageTotals,
} from '../../lib/overview-usage'
import { MetricSwitch, UsageSwitch } from './usage-controls'

const levels = [
  'bg-foreground/[0.07]',
  'bg-chart-1/20',
  'bg-chart-1/40',
  'bg-chart-1/60',
  'bg-chart-1/80',
  'bg-chart-1',
]

type HeatmapView = 'calendar' | 'hours'
type HeatmapCell = {
  label: string
  level: number
  totals: UsageTotals | null
  day?: DailyUsage
}

function heatLevel(value: number, max: number): number {
  if (value <= 0) return 0
  return Math.ceil(Math.sqrt(value / max) * (levels.length - 1))
}

function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`
}

function dayLabel(time: number, weekday: Intl.DateTimeFormat) {
  const day = new Date(time)
  const month = String(day.getMonth() + 1).padStart(2, '0')
  const date = String(day.getDate()).padStart(2, '0')
  return `${day.getFullYear()}-${month}-${date} · ${weekday.format(day)}`
}

function CellDetails(props: { cell: HeatmapCell; today: boolean }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { day, totals, label, level } = props.cell
  if (!totals) return null
  const items = [
    [t('Total Tokens'), formatNumber(totals.token_used, locale)],
    [t('Requests'), formatNumber(totals.count, locale)],
    [t('Consume'), formatUsage(totals.quota, 'quota', locale)],
  ]
  if (day) {
    items.push(
      [t('Active models'), formatNumber(day.activeModels, locale)],
      [t('Top model by tokens'), day.topModel || '—']
    )
  }
  return (
    <TooltipContent
      role='tooltip'
      sideOffset={8}
      className='bg-popover text-popover-foreground [&>div:last-child]:bg-popover pointer-events-none block w-60 max-w-[90vw] rounded-xl border px-3.5 py-3 shadow-lg'
    >
      <div className='mb-2 flex items-center gap-2 border-b pb-2 font-medium tabular-nums'>
        <span className={cn('size-2.5 rounded-xs', levels[level])} />
        {label}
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

// Keep a single tooltip for the entire grid, including touch and keyboard input.
const HeatmapGrid = memo(function HeatmapGrid(props: {
  cells: HeatmapCell[]
  weekdays: string[]
  metric: UsageMetric
  calendar: boolean
  filter?: number
  prefix: string
  touchInput: React.RefObject<boolean>
  onSelect: (index: number) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { cells, calendar, metric } = props
  const refs = useRef<(HTMLElement | null)[]>([])
  const [tabStop, setTabStop] = useState(() =>
    calendar ? cells.length - 1 : cells.findIndex((cell) => cell.totals)
  )
  const first = cells[0].day
  const offset = first ? (new Date(first.start).getDay() + 6) % 7 : 0
  const columns = calendar ? Math.ceil((offset + cells.length) / 7) : 24
  const month = new Intl.DateTimeFormat(locale, { month: 'short' })
  const gridTemplateColumns = `repeat(${columns},minmax(0,1fr))`
  const ticks = calendar
    ? cells.flatMap(({ day }, i) => {
        if (!day) return []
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
    : Array.from({ length: 8 }, (_, i) => (
        <span
          key={hourLabel(i * 3)}
          style={{ gridColumn: `${i * 3 + 1} / span 3` }}
        >
          {hourLabel(i * 3)}
        </span>
      ))
  const horizontal = calendar ? 7 : 1
  const vertical = calendar ? 1 : 24
  const steps: Record<string, number> = {
    ArrowRight: horizontal,
    ArrowLeft: -horizontal,
    ArrowUp: -vertical,
    ArrowDown: vertical,
  }
  return (
    <div
      className='text-muted-foreground mx-auto flex w-full min-w-0 gap-2 text-[10px]'
      style={{ maxWidth: 1306 }}
    >
      <div
        className='grid shrink-0 grid-rows-7 items-center pt-5 pb-0.5 leading-none'
        aria-hidden='true'
      >
        {props.weekdays.map((weekday, i) => (
          <span
            key={weekday}
            className={cn(calendar && i % 2 === 1 && 'invisible')}
          >
            {weekday}
          </span>
        ))}
      </div>
      <div
        className='min-w-0 flex-1 [scrollbar-width:none] overflow-x-auto'
        dir={calendar ? 'rtl' : 'ltr'}
      >
        <div
          dir='ltr'
          className={cn(
            'mx-auto p-0.5',
            calendar ? 'min-w-[1117px] sm:min-w-[587px]' : 'min-w-[280px]'
          )}
        >
          <div
            aria-hidden='true'
            className='grid h-[18px] gap-[3px] tabular-nums'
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
            {cells.map((cell, i) => {
              const row = calendar ? (offset + i) % 7 : Math.floor(i / 24)
              const column = calendar ? Math.floor((offset + i) / 7) : i % 24
              const today = calendar && i === cells.length - 1
              const style = { gridColumn: column + 1, gridRow: row + 1 }
              if (!cell.totals) {
                return (
                  <button
                    key={cell.label}
                    type='button'
                    disabled
                    aria-label={cell.label}
                    style={style}
                    className='border-foreground/15 h-[18px] rounded-[3px] border border-dashed'
                  />
                )
              }
              const filtered = props.filter !== undefined
              const match = cell.level === props.filter
              return (
                <TooltipTrigger
                  type='button'
                  key={cell.label}
                  id={props.prefix + i}
                  data-index={i}
                  aria-current={today ? 'date' : undefined}
                  aria-label={[
                    cell.label,
                    formatUsage(cell.totals[metric], metric, locale),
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
                    const step = steps[event.key]
                    if (!step) return
                    event.preventDefault()
                    if (
                      calendar &&
                      ((row === 0 && step === -1) || (row === 6 && step === 1))
                    ) {
                      return
                    }
                    const target = i + step
                    if (!calendar && Math.abs(step) === 1) {
                      // A rolling 24-hour window may cross Sunday into Monday.
                      refs.current[
                        (target + cells.length) % cells.length
                      ]?.focus()
                      return
                    }
                    refs.current[target]?.focus()
                  }}
                  style={style}
                  className={cn(
                    'w-full min-w-0 cursor-pointer rounded-[3px] transition-opacity outline-none ring-ring hover:opacity-100 hover:ring-1 focus-visible:opacity-100 focus-visible:ring-2 data-popup-open:ring-1',
                    calendar ? 'aspect-square' : 'h-[18px]',
                    levels[cell.level],
                    filtered && !match && 'opacity-20',
                    (match || (today && !filtered)) &&
                      'ring-1 ring-offset-1 ring-offset-card'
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

function UsageGrid(props: {
  daily: DailyUsage[]
  weekHours: (UsageTotals | null)[]
  calendar: boolean
  metric: UsageMetric
  onMetricChange: (metric: UsageMetric) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { daily, weekHours, calendar, metric } = props
  const prefix = useId()
  const touchInput = useRef(false)
  const [selected, setSelected] = useState<number | null>(null)
  const [pinned, setPinned] = useState<number>()
  const [preview, setPreview] = useState<number>()
  const { weekdays, cells, bins } = useMemo(() => {
    const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' })
    const weekdays = Array.from({ length: 7 }, (_, i) =>
      weekday.format(new Date(2024, 0, i + 1))
    )
    const totals = calendar ? daily : weekHours
    const max = Math.max(...totals.map((item) => item?.[metric] ?? 0))
    const bins = levels.map(() => ({ count: 0, min: Infinity, max: 0 }))
    const cells = totals.map((item, i): HeatmapCell => {
      const day = calendar ? daily[i] : undefined
      const label = day
        ? dayLabel(day.start, weekday)
        : `${weekdays[Math.floor(i / 24)]} · ${hourLabel(i % 24)}`
      const value = item?.[metric] ?? 0
      const level = heatLevel(value, max)
      if (item) {
        const bin = bins[level]
        bin.count++
        bin.min = Math.min(bin.min, value)
        bin.max = Math.max(bin.max, value)
      }
      return { day, label, totals: item, level }
    })
    return { weekdays, cells, bins }
  }, [daily, weekHours, calendar, locale, metric])
  const current = selected === null ? undefined : cells[selected]
  const active = pinned !== undefined && bins[pinned].count ? pinned : undefined
  const filter = active ?? preview
  const unit = { token_used: t('Tokens'), count: t('Requests'), quota: '' }[
    metric
  ]
  return (
    <>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <MetricSwitch
          label={t('Heatmap metric')}
          value={metric}
          onChange={(value) => {
            setPinned(undefined)
            setPreview(undefined)
            props.onMetricChange(value)
          }}
        />
        <div
          role='group'
          aria-label={t('Usage intensity')}
          className='text-muted-foreground flex items-center gap-px text-[11px]'
          onPointerLeave={() => setPreview(undefined)}
        >
          <span className='mr-1'>{t('Less')}</span>
          {bins.map(({ count, min, max }, i) => {
            const low = formatUsage(count ? min : 0, metric, locale, true)
            const high = formatUsage(max, metric, locale, true)
            const range = low === high ? high : `${low}–${high}`
            const label = count ? [range, unit].join(' ').trim() : t('No data')
            let size = calendar
              ? t('{{count}} days', { count })
              : t('{{count}} hours', { count })
            if (count === 1) size = calendar ? t('1 Day') : t('1 hour')
            return (
              <Tooltip key={levels[i]} disableHoverablePopup>
                <TooltipTrigger
                  type='button'
                  delay={0}
                  aria-label={`${label} · ${size}`}
                  aria-disabled={!count}
                  aria-pressed={active === i}
                  onPointerEnter={(event) => {
                    if (event.pointerType !== 'touch') {
                      setPreview(count ? i : undefined)
                    }
                  }}
                  onClick={() => {
                    if (!count) return
                    setPreview(undefined)
                    setPinned(active === i ? undefined : i)
                  }}
                  className='group focus-visible:ring-ring flex size-6 cursor-pointer items-center justify-center rounded-sm outline-none focus-visible:ring-2 aria-disabled:cursor-default sm:h-6 sm:w-[18px]'
                >
                  <span
                    className={cn(
                      'size-3.5 rounded-[3px] sm:size-3',
                      levels[i],
                      filter === i &&
                        'ring-1 ring-ring ring-offset-1 ring-offset-card'
                    )}
                  />
                </TooltipTrigger>
                <TooltipContent
                  role='tooltip'
                  className='bg-popover text-popover-foreground [&>div:last-child]:bg-popover block rounded-lg border px-2.5 py-2 shadow-md'
                >
                  <div className='flex items-center gap-1.5 font-medium'>
                    <span className={cn('size-2.5 rounded-xs', levels[i])} />
                    {label}
                  </div>
                  <p className='text-muted-foreground mt-1'>{size}</p>
                </TooltipContent>
              </Tooltip>
            )
          })}
          <span className='ml-1'>{t('More')}</span>
        </div>
      </div>
      <Tooltip
        open={!!current}
        triggerId={selected === null ? null : prefix + selected}
        disableHoverablePopup
        onOpenChange={(open, details) => {
          // Touch browsers can fire a synthetic mouseleave immediately after a tap.
          if (
            !open &&
            touchInput.current &&
            details.reason === 'trigger-hover'
          ) {
            return
          }
          const index = details.trigger?.getAttribute('data-index')
          setSelected(open && index != null ? Number(index) : null)
        }}
      >
        <HeatmapGrid
          calendar={calendar}
          metric={metric}
          cells={cells}
          weekdays={weekdays}
          touchInput={touchInput}
          filter={filter}
          prefix={prefix}
          onSelect={setSelected}
        />
        {current && (
          <CellDetails
            cell={current}
            today={calendar && selected === cells.length - 1}
          />
        )}
      </Tooltip>
    </>
  )
}

export function ActivityHeatmap({
  dashboard,
}: {
  dashboard: OverviewUsageDashboard
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { usage, days } = dashboard
  const [metric, setMetric] = useState<UsageMetric>('token_used')
  const [view, setView] = useState<HeatmapView>('calendar')
  const calendar = view === 'calendar'
  const history = calendar ? dashboard.heatmapHistory : dashboard.history
  const metricLabel = {
    token_used: t('Tokens'),
    count: t('Requests'),
    quota: t('Cost'),
  }[metric]
  const period =
    days === 1 ? t('Last 24 hours') : t('Last {{count}} days', { count: days })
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
          {t('{{metric}} heatmap', { metric: metricLabel })}
          <span className='text-muted-foreground text-xs font-normal'>
            {calendar ? t('Past year') : period}
          </span>
        </h2>
        <UsageSwitch<HeatmapView>
          label={t('Heatmap view')}
          value={view}
          options={[
            ['calendar', t('Calendar')],
            ['hours', t('Weekday × hour')],
          ]}
          onChange={setView}
        />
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
          <UsageGrid
            key={calendar ? usage.daily[0].start : dashboard.search.startTime}
            daily={usage.daily}
            weekHours={usage.weekHours}
            calendar={calendar}
            metric={metric}
            onMetricChange={setMetric}
          />
          {calendar ? (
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
          ) : (
            <p className='text-muted-foreground border-t border-dashed pt-3 text-xs leading-5'>
              {t(
                'Totals by local weekday and hour · {{timezone}} · Dashed cells are outside the selected period',
                {
                  timezone: new Intl.DateTimeFormat(locale).resolvedOptions()
                    .timeZone,
                }
              )}
            </p>
          )}
        </>
      )}
    </Card>
  )
}
