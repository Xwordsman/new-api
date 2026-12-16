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
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowUpRight, PieChart, RadioTower, Trophy } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { getMonitorSnapshot } from '@/extensions/channel-monitor/api'
import { HistoryStrip } from '@/extensions/channel-monitor/components/history-strip'
import { useIsSidebarModuleVisible } from '@/hooks/use-sidebar-config'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { formatChartTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import type { OverviewUsageDashboard } from '../../hooks/use-overview-usage'
import {
  formatUsage,
  groupUsage,
  type SpendDimension,
} from '../../lib/overview-usage'
import { UsageSwitch } from './usage-controls'

export function UserRanking({
  dashboard,
}: {
  dashboard: OverviewUsageDashboard
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { users, userStats, search } = dashboard
  const title = t('User Consumption Ranking')
  return (
    <Card data-card-hover='false' className='min-w-0 gap-3 px-4 sm:px-5'>
      <div className='flex items-center justify-between gap-2'>
        <h2 className='flex items-center gap-2 font-semibold'>
          <Trophy className='text-primary size-4' />
          {title}
        </h2>
        <span className='text-muted-foreground text-xs'>
          {t('Top {{count}}', { count: 5 })}
        </span>
      </div>
      {users.isPending && <Skeleton className='h-52' />}
      {users.isError && (
        <Button variant='outline' onClick={() => void users.refetch()}>
          {t('Retry')}
        </Button>
      )}
      {users.data && !userStats.active && (
        <p className='text-muted-foreground text-xs'>{t('No recent usage')}</p>
      )}
      {userStats.active > 0 && (
        <ol
          aria-label={title}
          className='divide-border/60 flex flex-1 flex-col divide-y'
        >
          {userStats.ranking.map((user, index) => (
            <li key={user.name} className='flex max-h-16 flex-1'>
              <Link
                to='/usage-logs/$section'
                params={{ section: 'common' }}
                search={{ ...search, username: user.name }}
                className='group hover:text-primary flex w-full min-w-0 items-center gap-3 py-2 text-sm'
              >
                <span
                  className={cn(
                    'grid size-6 shrink-0 place-items-center rounded-md text-xs font-medium tabular-nums',
                    index < 3
                      ? 'bg-primary/10 text-primary'
                      : 'bg-muted text-muted-foreground'
                  )}
                >
                  {formatNumber(index + 1, locale)}
                </span>
                <div className='min-w-0 flex-1'>
                  <div className='truncate font-medium' title={user.name}>
                    {user.name}
                  </div>
                  <p className='text-muted-foreground text-xs tabular-nums'>
                    {t('{{requests}} requests', {
                      requests: formatNumber(user.count, locale),
                    })}
                  </p>
                </div>
                <span className='font-semibold tabular-nums'>
                  {formatUsage(user.quota, 'quota', locale)}
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </Card>
  )
}

function ChannelSummary() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const role = useAuthStore((state) => state.auth.user?.role)
  const monitor = useQuery({
    queryKey: ['channel-monitor', 'snapshot', '24h', role],
    queryFn: () => getMonitorSnapshot('24h'),
    staleTime: 25000,
    refetchInterval: 30000,
  })
  if (monitor.data && !monitor.data.enabled) return null
  const topGroups = monitor.data?.groups
    .map((group) => ({
      group,
      rate:
        group.status_source === 'probe' && group.probe_summary
          ? group.probe_summary.success_rate
          : group.success_rate,
    }))
    .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1))
    .slice(0, 6)
  return (
    <Card data-card-hover='false' className='min-w-0 px-4 sm:px-5'>
      <div className='flex items-center justify-between gap-2'>
        <h2 className='flex items-center gap-2 font-semibold'>
          <RadioTower className='text-primary size-4' />
          {t('Channel monitor')}
        </h2>
        <Button
          size='sm'
          variant='link'
          className='px-0 text-xs'
          render={<Link to='/channel-monitor' />}
        >
          {t('View all')}
          <ArrowUpRight data-icon='inline-end' />
        </Button>
      </div>
      {monitor.isPending && <Skeleton className='h-32' />}
      {monitor.isError && (
        <Button variant='outline' onClick={() => void monitor.refetch()}>
          {t('Retry')}
        </Button>
      )}
      {monitor.data && (
        <div className='space-y-3'>
          <div className='text-muted-foreground flex justify-between text-xs'>
            <span>{t('Last 24 hours')}</span>
            <span>{t('Success rate')}</span>
          </div>
          {monitor.data.groups.length === 0 && (
            <p className='text-muted-foreground text-xs'>{t('No data')}</p>
          )}
          {topGroups?.map(({ group, rate }) => (
            <div
              key={group.group}
              className='grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_4rem] items-center gap-2 text-xs'
            >
              <span
                className='truncate font-medium'
                title={group.display_name || group.group}
              >
                {group.display_name || group.group}
              </span>
              <HistoryStrip buckets={group.timeline} className='h-5' />
              <span className='text-right tabular-nums'>
                {rate == null ? '—' : `${formatNumber(rate, locale)}%`}
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

export function UsageInsights({
  dashboard,
}: {
  dashboard: OverviewUsageDashboard
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { isAdmin, usage, history, flow, search } = dashboard
  const [dimension, setDimension] = useState<SpendDimension>(
    isAdmin ? 'group' : 'key'
  )
  const [limit, setLimit] = useState(20)
  const { daily, weekCost, previousCost } = usage
  const monitor = useIsSidebarModuleVisible('/channel-monitor')
  const { items, total } = useMemo(
    () => groupUsage(flow.data ?? [], dimension),
    [flow.data, dimension]
  )
  const week = daily.slice(-7)
  const peak = week.reduce((best, day) => (day.quota > best.quota ? day : best))
  const money = (amount: number) => formatUsage(amount, 'quota', locale)
  const change =
    daily.length >= 14 && previousCost > 0
      ? new Intl.NumberFormat(locale, {
          style: 'percent',
          signDisplay: 'exceptZero',
          useGrouping: false,
          maximumFractionDigits: 0,
        }).format((weekCost - previousCost) / previousCost)
      : '—'
  return (
    <div className='grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3 xl:has-[>:last-child:nth-child(2)]:grid-cols-2'>
      {daily.length >= 7 && history.data && (
        <Card
          role='region'
          aria-label={t('Last 7 days')}
          data-card-hover='false'
          className='min-h-80 min-w-0 gap-3 px-4 tabular-nums sm:min-h-96 sm:px-5'
        >
          <div className='flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1'>
            <div className='flex flex-wrap items-baseline gap-x-2'>
              <h2 className='font-semibold'>{t('Last 7 days')}</h2>
              <span className='text-muted-foreground text-xs'>
                {t('Daily average')} {money(weekCost / 7)}
              </span>
            </div>
            <strong className='ml-auto text-xl font-semibold'>
              {money(weekCost)}
            </strong>
          </div>
          <dl className='grid grid-cols-2 gap-3'>
            <div>
              <dt className='text-muted-foreground text-xs'>
                {t('vs. previous 7 days')}
              </dt>
              <dd className='mt-0.5 font-medium'>{change}</dd>
            </div>
            <div>
              <dt className='text-muted-foreground text-xs'>
                {t('Highest spending day')}
              </dt>
              <dd className='mt-0.5 font-medium'>
                {peak.quota > 0
                  ? `${money(peak.quota)} · ${formatChartTime(peak.start / 1000)}`
                  : '—'}
              </dd>
            </div>
          </dl>
          <div className='mt-auto grid h-44 grid-cols-7 gap-1 text-[10px] sm:h-52 sm:gap-1.5 sm:text-[11px]'>
            {week.map((day, index) => {
              const today = index === week.length - 1
              const date = formatChartTime(day.start / 1000)
              const label = `${date} · ${money(day.quota)}`
              const labelOptions = { locale, showSymbol: false }
              let shortCost = formatQuotaWithCurrency(day.quota, {
                ...labelOptions,
                digitsSmall: 2,
                minimumNonZero: 0.0001,
              })
              if (day.quota > 0 && shortCost === formatNumber(0, locale)) {
                shortCost = formatQuotaWithCurrency(day.quota, labelOptions)
              } else if (shortCost.length > 6) {
                shortCost = formatQuotaWithCurrency(day.quota, {
                  ...labelOptions,
                  compact: true,
                })
              }
              return (
                <Link
                  key={day.start}
                  to='/usage-logs/$section'
                  params={{ section: 'common' }}
                  search={{ ...search, startTime: day.start, endTime: day.end }}
                  title={label}
                  aria-label={label}
                  aria-current={today ? 'date' : undefined}
                  className={cn(
                    'group flex min-w-0 flex-col items-center gap-1.5 rounded-sm',
                    today ? 'font-semibold' : 'text-muted-foreground'
                  )}
                >
                  <span className='w-full truncate text-center'>
                    {shortCost}
                  </span>
                  <span className='border-border flex w-full flex-1 items-end justify-center border-b'>
                    {day.quota > 0 && (
                      <span
                        className={cn(
                          'w-2/3 max-w-10 rounded-t-sm transition-colors group-hover:bg-chart-1',
                          today ? 'bg-chart-1' : 'bg-chart-1/45'
                        )}
                        style={{
                          height: `max(2px, ${(day.quota / peak.quota) * 100}%)`,
                        }}
                      />
                    )}
                  </span>
                  <span>{today ? t('Today') : date}</span>
                </Link>
              )
            })}
          </div>
        </Card>
      )}
      <Card data-card-hover='false' className='min-w-0 px-4 sm:px-5'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h2 className='flex items-center gap-2 font-semibold'>
            <PieChart className='text-primary size-4' />
            {t('Spend breakdown')}
          </h2>
          <UsageSwitch
            label={t('Spend breakdown')}
            value={dimension}
            onChange={(value) => {
              setDimension(value)
              setLimit(20)
            }}
            options={
              isAdmin
                ? [
                    ['group', t('Groups')],
                    ['channel', t('Channels')],
                  ]
                : [
                    ['key', t('Key')],
                    ['group', t('Groups')],
                  ]
            }
          />
        </div>
        {flow.isPending && <Skeleton className='h-32' />}
        {flow.isError && (
          <Button variant='outline' onClick={() => void flow.refetch()}>
            {t('Retry')}
          </Button>
        )}
        {flow.data && items.length === 0 && (
          <p className='text-muted-foreground text-xs'>
            {t('No recent usage')}
          </p>
        )}
        <div className='max-h-60 space-y-4 overflow-y-auto'>
          {items.slice(0, limit).map((item) => {
            const share = total ? (100 * item.quota) / total : 0
            const name = item.name || t('Unknown')
            const filter = {
              channel: { channel: String(item.id) },
              key: { token: item.name },
              group: { group: item.name },
            }[dimension]
            return (
              <Link
                key={item.id}
                className='hover:text-primary block space-y-1.5 text-xs'
                to='/usage-logs/$section'
                params={{ section: 'common' }}
                search={{ ...search, ...filter }}
              >
                <div className='flex justify-between gap-2 font-medium'>
                  <span className='truncate' title={name}>
                    {dimension === 'channel' && !!item.id && (
                      <span className='text-muted-foreground me-1.5'>
                        #{item.id}
                      </span>
                    )}
                    {name}
                  </span>
                  <span className='shrink-0 tabular-nums'>
                    {money(item.quota)}
                  </span>
                </div>
                <Progress
                  value={share}
                  aria-label={name}
                  className='[&_[data-slot=progress-track]]:h-1.5'
                />
                <div className='text-muted-foreground flex justify-between text-[11px] tabular-nums'>
                  <span>
                    {t('{{requests}} requests', {
                      requests: formatNumber(item.count, locale),
                    })}{' '}
                    · {formatUsage(item.token_used, 'token_used', locale, true)}{' '}
                    {t('Tokens')}
                  </span>
                  <span>{formatNumber(share, locale)}%</span>
                </div>
              </Link>
            )
          })}
          {items.length > limit && (
            <Button
              size='sm'
              variant='ghost'
              className='w-full'
              onClick={() => setLimit(limit + 20)}
            >
              {t('Load more')}
            </Button>
          )}
        </div>
      </Card>
      {monitor && <ChannelSummary />}
    </div>
  )
}
