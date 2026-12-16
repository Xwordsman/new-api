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
import { ChartColumn, ChevronDown, ChevronUp } from 'lucide-react'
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
import { formatNumber } from '@/lib/format'

import type { OverviewUsageDashboard } from '../../hooks/use-overview-usage'
import { getDashboardChartColors } from '../../lib/charts'
import { formatUsage, type UsageMetric } from '../../lib/overview-usage'
import { LineSparkline } from '../ui/stat-card'
import { MetricSwitch } from './usage-controls'

export function ModelUsagePanel({
  dashboard,
}: {
  dashboard: OverviewUsageDashboard
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [metric, setMetric] = useState<UsageMetric>('token_used')
  const [expanded, setExpanded] = useState(false)
  const { usage, history, search, days } = dashboard
  const { buckets, totals, models } = usage
  const colors = getDashboardChartColors(models.length)
  const ranked = models
    .map((model, i) => ({ ...model, color: colors[i % colors.length] }))
    .sort((a, b) => b[metric] - a[metric])
  const max = Math.max(...buckets.map((bucket) => bucket[metric]))
  const axis = new Intl.DateTimeFormat(
    locale,
    days === 1
      ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
      : { month: 'numeric', day: 'numeric' }
  )
  const tooltipDate = new Intl.DateTimeFormat(
    locale,
    days === 1
      ? {
          month: 'numeric',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }
      : { dateStyle: 'medium' }
  )
  const format = (amount: number) => formatUsage(amount, metric, locale, true)
  const legend = ranked.slice(0, 6)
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
                {legend.map((model) => (
                  <span
                    key={model.name}
                    className='text-muted-foreground flex min-w-0 items-center gap-1.5'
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
                      const parts = ranked.filter(
                        (model) => model.series[i][metric] > 0
                      )
                      const title = `${tooltipDate.format(
                        bucket.start
                      )} · ${format(bucket[metric])}`
                      return (
                        <Tooltip key={bucket.start}>
                          <TooltipTrigger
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
                                  style={{
                                    backgroundColor: model.color,
                                    flexGrow: model.series[i][metric],
                                  }}
                                />
                              ))}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent className='space-y-1 tabular-nums'>
                            <p className='font-medium'>{title}</p>
                            {parts.slice(0, 8).map((model) => (
                              <div
                                key={model.name}
                                className='flex items-center gap-2'
                              >
                                <span
                                  className='size-2 rounded-full'
                                  style={{ backgroundColor: model.color }}
                                />
                                {model.name || t('Unknown')}
                                <span className='ml-auto pl-3'>
                                  {format(model.series[i][metric])}
                                </span>
                              </div>
                            ))}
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
            data={expanded ? ranked : ranked.slice(0, 6)}
            getRowKey={(model) => model.name}
            columns={[
              {
                id: 'model',
                header: t('Model'),
                cell: (model) => (
                  <Link
                    className='hover:text-primary flex max-w-[46vw] items-center gap-1.5 text-xs font-medium sm:max-w-60 sm:gap-2'
                    to='/usage-logs/$section'
                    params={{ section: 'common' }}
                    search={{ ...search, model: model.name }}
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
                  </Link>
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
              onClick={() => setExpanded(!expanded)}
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
