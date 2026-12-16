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
import { Link } from '@tanstack/react-router'
import { ArrowRight, ChartColumn, ChevronDown, ChevronUp } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StaticDataTable } from '@/components/data-table'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { toIntlLocale } from '@/i18n/languages'
import dayjs from '@/lib/dayjs'
import { formatNumber } from '@/lib/format'
import { formatChartTime } from '@/lib/time'
import { cn } from '@/lib/utils'

import type { OverviewUsageDashboard } from '../../hooks/use-overview-usage'
import {
  formatUsage,
  type UsageBucket,
  type UsageMetric,
} from '../../lib/overview-usage'
import { LineSparkline } from '../ui/stat-card'
import { MetricSwitch } from './usage-controls'

const chartColors = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--info)',
  'color-mix(in oklab, var(--chart-3) 65%, var(--primary))',
  'var(--success)',
]
const modelColors = [
  ...chartColors,
  ...chartColors.map(
    (color) => `color-mix(in oklab, ${color} 65%, var(--card))`
  ),
  ...chartColors.map(
    (color) => `color-mix(in oklab, ${color} 65%, var(--foreground))`
  ),
]

function TrendTooltip({
  bucket,
  period,
  hourly,
  metric,
  parts,
  focusModel,
}: {
  bucket: UsageBucket
  period: string
  hourly: boolean
  metric: UsageMetric
  parts: { name: string; color: string; value: number }[]
  focusModel?: string
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const sorted = [...parts].sort((a, b) => b.value - a.value)
  if (sorted.length > 8) {
    const selected = sorted.findIndex((part) => part.name === focusModel)
    if (selected >= 7) {
      const [highlight] = sorted.splice(selected, 1)
      sorted.splice(6, 0, highlight)
    }
    const rest = sorted.splice(7)
    sorted.push({
      name: t('Other'),
      color: 'var(--muted-foreground)',
      value: rest.reduce((sum, part) => sum + part.value, 0),
    })
  }
  const tokens = `${formatUsage(bucket.token_used, 'token_used', locale, true)} ${t('Tokens')}`
  const requests = t('{{requests}} requests', {
    requests: formatNumber(bucket.count, locale),
  })
  const cost = formatUsage(bucket.quota, 'quota', locale)
  return (
    <>
      <div className='flex flex-wrap items-center justify-between gap-x-2 font-medium'>
        <span>{period}</span>
        <span className='ml-auto'>
          {formatUsage(bucket[metric], metric, locale)}
        </span>
      </div>
      {sorted.length > 0 && (
        <ul className='mt-2 space-y-1.5 border-t pt-2'>
          {sorted.map((part) => (
            <li
              key={part.name + part.color}
              className={cn(
                'flex items-center gap-2',
                focusModel !== undefined &&
                  part.name !== focusModel &&
                  'opacity-60'
              )}
            >
              <span
                className='size-2 shrink-0 rounded-[2px]'
                style={{ backgroundColor: part.color }}
              />
              <span className='text-muted-foreground min-w-0 flex-1 truncate'>
                {part.name || t('Unknown')}
              </span>
              <span>{formatUsage(part.value, metric, locale)}</span>
            </li>
          ))}
        </ul>
      )}
      <footer className='text-muted-foreground mt-2 border-t pt-2 text-[11px] leading-4'>
        <p>
          {metric === 'token_used' ? cost : tokens} ·{' '}
          {metric === 'count' ? cost : requests}
        </p>
        <p>
          {hourly
            ? t('Click to view logs for this hour')
            : t('Click to view logs for this day')}{' '}
          <ArrowRight aria-hidden className='inline size-3' />
        </p>
      </footer>
    </>
  )
}

export function ModelUsagePanel({
  dashboard,
}: {
  dashboard: OverviewUsageDashboard
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [selectedMetric, setMetric] = useState<UsageMetric>()
  const [expanded, setExpanded] = useState(false)
  const [selectedModel, setSelectedModel] = useState<string>()
  const { usage, history, search, days } = dashboard
  const { buckets, totals, models } = usage
  const metric = selectedMetric ?? (totals.quota > 0 ? 'quota' : 'token_used')
  const ranked = models
    .map((model, i) => ({
      ...model,
      color: modelColors[i % modelColors.length],
    }))
    .sort((a, b) => b[metric] - a[metric])
  const max = Math.max(...buckets.map((bucket) => bucket[metric]))
  const axis = new Intl.DateTimeFormat(
    locale,
    days === 1
      ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
      : { month: 'numeric', day: 'numeric' }
  )
  const format = (amount: number) => formatUsage(amount, metric, locale, true)
  const legend = ranked.slice(0, 6)
  const visible = expanded ? ranked : legend
  const focused = visible.find((model) => model.name === selectedModel)
  const focusModel = focused?.name
  const dimmed = (name: string) =>
    focusModel !== undefined && name !== focusModel
  const legendItems =
    focused && !legend.includes(focused)
      ? [...legend.slice(0, 5), focused]
      : legend
  const metricLabel = {
    token_used: t('Tokens'),
    quota: t('Cost'),
    count: t('Requests'),
  }[metric]
  if (history.isError && !history.data) return null
  return (
    <Card data-card-hover='false' className='min-w-0 px-4 sm:px-5'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h2 className='flex items-center gap-2 font-semibold'>
          <ChartColumn className='text-primary size-4' />
          {t('Usage trends')}
        </h2>
        <MetricSwitch
          label={t('Trend metric')}
          value={metric}
          onChange={setMetric}
        />
      </div>
      {history.isPending && <Skeleton className='h-48' />}
      {history.data && models.length === 0 && (
        <p className='text-muted-foreground py-5 text-center text-xs'>
          {t(
            'No usage logs available. Logs will appear here once API calls are made.'
          )}
        </p>
      )}
      {history.data && models.length > 0 && (
        <>
          {max > 0 && (
            <>
              <div className='flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs'>
                {legendItems.map((model) => (
                  <span
                    key={model.name}
                    className={cn(
                      'text-muted-foreground flex min-w-0 items-center gap-1.5',
                      dimmed(model.name) && 'opacity-50'
                    )}
                  >
                    <span
                      className='size-2 shrink-0 rounded-full'
                      style={{ backgroundColor: model.color }}
                    />
                    <span className='truncate'>
                      {model.name || t('Unknown')}
                    </span>
                  </span>
                ))}
                {ranked.length > legend.length && (
                  <span className='text-muted-foreground'>
                    +{formatNumber(ranked.length - legend.length, locale)}
                  </span>
                )}
              </div>
              <div className='mt-1 flex h-52 gap-2 text-[10px] tabular-nums sm:h-60 sm:gap-4 sm:text-xs'>
                <div className='text-muted-foreground flex flex-col justify-between pb-6 text-right'>
                  {[1, 0.75, 0.5, 0.25, 0].map((scale) => (
                    <span className='leading-none' key={scale}>
                      {format(max * scale)}
                    </span>
                  ))}
                </div>
                <div className='min-w-0 flex-1 pt-1.5'>
                  <div className='relative flex h-[calc(100%-1.875rem)] justify-around'>
                    {[0, 25, 50, 75, 100].map((tick) => (
                      <span
                        key={tick}
                        className='absolute inset-x-0 border-t border-dashed'
                        style={{ top: `${tick}%` }}
                      />
                    ))}
                    {buckets.map((bucket, i) => {
                      const parts = ranked
                        .filter((model) => model.series[i][metric] > 0)
                        .map((model) => ({
                          name: model.name,
                          color: model.color,
                          value: model.series[i][metric],
                        }))
                      const period =
                        days === 1
                          ? `${formatChartTime(bucket.start / 1000, 'hour')}–${dayjs(bucket.end).format('HH:mm')}`
                          : formatChartTime(bucket.start / 1000)
                      const title = `${period} · ${format(bucket[metric])}`
                      return (
                        <Tooltip key={bucket.start} disableHoverablePopup>
                          <TooltipTrigger
                            delay={0}
                            render={
                              <Link
                                aria-label={`${t('Usage Logs')} · ${title}`}
                                to='/usage-logs/$section'
                                params={{ section: 'common' }}
                                search={{
                                  ...search,
                                  startTime: bucket.start,
                                  endTime: bucket.end,
                                }}
                                className='hover:bg-muted/60 focus-visible:ring-primary relative flex h-full min-w-0 flex-1 items-end justify-center rounded-md focus-visible:ring-2'
                              />
                            }
                          >
                            <span
                              className='flex w-[70%] max-w-14 flex-col-reverse overflow-hidden rounded-t-[3px] sm:rounded-t-md'
                              style={{
                                height: `${(bucket[metric] / max) * 100}%`,
                              }}
                            >
                              {parts.map((model) => (
                                <span
                                  key={model.name}
                                  data-model={model.name}
                                  className={cn(
                                    'transition-opacity',
                                    dimmed(model.name) && 'opacity-25'
                                  )}
                                  style={{
                                    backgroundColor: model.color,
                                    flexGrow: model.value,
                                    minHeight: `min(2px, ${100 / parts.length}%)`,
                                  }}
                                />
                              ))}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent
                            role='tooltip'
                            side='left'
                            align='start'
                            sideOffset={8}
                            className='bg-popover text-popover-foreground pointer-events-none block w-60 max-w-[90vw] rounded-xl border px-3.5 py-3 tabular-nums shadow-lg [&>div:last-child]:hidden'
                          >
                            <TrendTooltip
                              bucket={bucket}
                              period={period}
                              hourly={days === 1}
                              metric={metric}
                              parts={parts}
                              focusModel={focusModel}
                            />
                          </TooltipContent>
                        </Tooltip>
                      )
                    })}
                  </div>
                  <div className='text-muted-foreground mt-2 flex justify-around'>
                    {buckets.map((bucket, i) => (
                      <span
                        key={bucket.start}
                        className='relative flex min-w-0 flex-1 justify-center'
                      >
                        {i % Math.ceil(buckets.length / 6) === 0 && (
                          <span className='absolute whitespace-nowrap'>
                            {axis.format(bucket.start)}
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}
          <StaticDataTable
            className='min-w-0'
            tableProps={{ 'aria-label': t('Usage by model') }}
            data={visible}
            getRowKey={(model) => model.name}
            getRowClassName={(model) =>
              cn(
                'relative transition-opacity',
                focusModel === model.name && 'bg-muted/70',
                dimmed(model.name) &&
                  'opacity-50! hover:opacity-100! focus-within:opacity-100!'
              )
            }
            columns={[
              {
                id: 'model',
                header: t('Model'),
                cell: (model) => (
                  <Button
                    variant='ghost'
                    aria-label={model.name || t('Unknown')}
                    aria-pressed={focusModel === model.name}
                    className='hover:text-primary flex h-auto max-w-[46vw] cursor-pointer items-center gap-1.5 p-0 text-left text-xs font-medium after:absolute after:inset-0 after:z-10 hover:bg-transparent active:translate-none! sm:max-w-60 sm:gap-2'
                    onClick={() =>
                      setSelectedModel(
                        focusModel === model.name ? undefined : model.name
                      )
                    }
                  >
                    <span
                      className='size-2.5 shrink-0 rounded-full'
                      style={{ backgroundColor: model.color }}
                    />
                    <span className='min-w-0'>
                      <span className='block truncate' title={model.name}>
                        {model.name || t('Unknown')}
                      </span>
                      <span className='text-muted-foreground mt-1 flex flex-wrap gap-x-2 sm:hidden'>
                        <span
                          data-table-text='secondary'
                          className='whitespace-nowrap'
                        >
                          {formatUsage(
                            model.token_used,
                            'token_used',
                            locale,
                            true
                          )}{' '}
                          {t('Tokens')}
                        </span>
                        <span
                          data-table-text='secondary'
                          className='whitespace-nowrap'
                        >
                          {t('{{requests}} requests', {
                            requests: formatNumber(model.count, locale),
                          })}
                        </span>
                      </span>
                    </span>
                  </Button>
                ),
              },
              {
                id: 'trend',
                header: t('Trend'),
                className: 'hidden lg:table-cell',
                cellClassName: 'hidden lg:table-cell',
                cell: (model) => (
                  <div className='w-24 [&>div]:h-6'>
                    <LineSparkline
                      values={model.series.map((bucket) => bucket[metric])}
                      tone='accent-1'
                      color={model.color}
                    />
                  </div>
                ),
              },
              {
                id: 'cost',
                header: t('Cost'),
                className: 'text-right',
                cellClassName: 'text-right text-xs tabular-nums',
                cell: (model) => formatUsage(model.quota, 'quota', locale),
              },
              {
                id: 'tokens',
                header: t('Tokens'),
                className: 'hidden text-right sm:table-cell',
                cellClassName:
                  'hidden text-right text-xs tabular-nums sm:table-cell',
                cell: (model) => formatNumber(model.token_used, locale),
              },
              {
                id: 'count',
                header: t('Requests'),
                className: 'hidden text-right sm:table-cell',
                cellClassName:
                  'hidden text-right text-xs tabular-nums sm:table-cell',
                cell: (model) => formatNumber(model.count, locale),
              },
              {
                id: 'share',
                header: (
                  <>
                    <span className='hidden sm:inline'>{metricLabel} </span>
                    {t('Share')}
                  </>
                ),
                className: 'text-right',
                cellClassName: 'text-right text-xs tabular-nums',
                cell: (model) => {
                  if (!totals[metric]) return '—'
                  const share = (100 * model[metric]) / totals[metric]
                  return (
                    <div className='flex items-center justify-end gap-2'>
                      <span className='bg-muted hidden h-1.5 w-16 overflow-hidden rounded-full sm:block'>
                        <span
                          className='block h-full rounded-full'
                          style={{
                            width: `${share}%`,
                            backgroundColor: model.color,
                          }}
                        />
                      </span>
                      <span className='sm:w-14'>
                        {formatNumber(share, locale)}%
                      </span>
                    </div>
                  )
                },
              },
            ]}
          />
          {ranked.length > 6 && (
            <Button
              size='sm'
              className='self-center'
              variant='ghost'
              aria-expanded={expanded}
              onClick={() => {
                if (expanded && focused && !legend.includes(focused)) {
                  setSelectedModel(undefined)
                }
                setExpanded(!expanded)
              }}
            >
              {expanded ? <ChevronUp /> : <ChevronDown />}
              {expanded ? t('Collapse') : t('View all')}
            </Button>
          )}
        </>
      )}
    </Card>
  )
}
