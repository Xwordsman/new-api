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
import {
  Activity,
  ArrowUpRight,
  Coins,
  Layers,
  Receipt,
  Wallet,
  Users,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { StaggerContainer, StaggerItem } from '@/components/page-transition'
import { StatCardValue } from '@/components/stat-card-value'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { useIsSidebarModuleVisible } from '@/hooks/use-sidebar-config'
import { toIntlLocale } from '@/i18n/languages'
import { getCurrencyDisplay } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { OverviewUsageDashboard } from '../../hooks/use-overview-usage'
import { formatUsage, type UsageTotals } from '../../lib/overview-usage'
import { StatCard } from '../ui/stat-card'

function costPerRequest(item: UsageTotals) {
  return item.count ? item.quota / item.count : 0
}

export function SummaryCards({
  dashboard,
}: {
  dashboard: OverviewUsageDashboard
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const {
    isAdmin,
    users,
    userStats,
    usage,
    history,
    quota,
    usedQuota,
    requestCount,
    search,
  } = dashboard
  const { buckets, totals, models, weekCost, daily } = usage
  const { meta } = getCurrencyDisplay()
  const symbol = meta.kind === 'tokens' ? undefined : meta.symbol
  const wallet = useIsSidebarModuleVisible('/wallet')
  const money = (amount: number) => formatUsage(amount, 'quota', locale)
  const estimate =
    weekCost > 0 ? (quota * Math.min(7, daily.length)) / weekCost : null
  let runway = t('No recent usage')
  if (quota <= 0) runway = t('Balance depleted')
  else if (history.data === undefined) runway = '—'
  else if (estimate !== null) {
    runway =
      estimate < 1
        ? t('Less than 1 day left')
        : `~${formatNumber(Math.floor(estimate), locale)} ${t('days')}`
  }
  const minutes = (search.endTime + 1 - search.startTime) / 60_000
  const average = usage.days === 1 ? t('Hourly average') : t('Daily average')
  const activeUsers = {
    title: t('Active users'),
    icon: Users,
    value: formatNumber(userStats.active, locale),
    description: `${t('Spend per active user')} · ${userStats.active ? money(userStats.total / userStats.active) : '—'}`,
    sparkline: userStats.series,
    tone: 'accent-1',
    iconTone: 'primary',
    style: 'col-span-full xl:col-span-1',
    query: users,
  } as const
  const items = [
    ...(isAdmin ? [activeUsers] : []),
    {
      title: t('Period spend'),
      icon: Coins,
      value: money(totals.quota),
      currencySymbol: symbol,
      description: isAdmin
        ? `${average} · ${money(totals.quota / buckets.length)}`
        : `${t('Total consumed')} · ${money(usedQuota)}`,
      query: history,
      sparkline: buckets.map((item) => item.quota),
      tone: 'accent-1',
      iconTone: 'warning',
      style: 'overview-metric-card-today',
    },
    {
      title: t('Requests'),
      icon: Activity,
      value: formatNumber(totals.count, locale),
      description: isAdmin
        ? `${t('Average RPM')} · ${formatNumber(totals.count / minutes, locale)}`
        : `${t('Total requests made')} · ${formatNumber(requestCount, locale)}`,
      query: history,
      sparkline: buckets.map((item) => item.count),
      tone: 'accent-3',
      iconTone: 'info',
      style: 'overview-metric-card-requests',
    },
    {
      title: t('Total Tokens'),
      icon: Layers,
      value: formatUsage(totals.token_used, 'token_used', locale, true),
      description: `${t('Active models')} · ${formatNumber(models.length, locale)}`,
      query: history,
      sparkline: buckets.map((item) => item.token_used),
      tone: 'accent-2',
      iconTone: 'chart-2',
      style: 'overview-metric-card-history',
    },
    {
      title: t('Cost per request'),
      icon: Receipt,
      value: totals.count ? money(costPerRequest(totals)) : '—',
      currencySymbol: symbol,
      description: `${t('Tokens per request')} · ${
        totals.count
          ? formatNumber(Math.round(totals.token_used / totals.count), locale)
          : '—'
      }`,
      query: history,
      sparkline: buckets.map(costPerRequest),
      tone: 'accent-1',
      iconTone: 'chart-4',
      style:
        '[--metric-accent:var(--chart-4)] [--overview-accent-1:var(--chart-4)]',
    },
  ] as const
  return (
    <section aria-label={t('Usage at a glance')}>
      <StaggerContainer className='grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-5'>
        {!isAdmin && (
          <StaggerItem className='console-metric overview-metric-card col-span-full flex min-w-0 flex-col gap-2 rounded-xl border p-4 xl:col-span-1'>
            <div className='text-muted-foreground flex items-center gap-2 text-xs font-medium'>
              <IconBadge tone='primary' size='stat'>
                <Wallet />
              </IconBadge>
              {t('Credit remaining')}
            </div>
            <StatCardValue
              value={money(quota)}
              currencySymbol={symbol}
              className='text-3xl sm:text-[30px]'
            />
            <div
              className='text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs'
              title={
                daily.length >= 7
                  ? t('Based on the last 7 days of usage')
                  : undefined
              }
            >
              <span
                className={cn(
                  'size-1.5 rounded-full bg-success',
                  estimate !== null && estimate < 3 && 'bg-warning',
                  quota <= 0 && 'bg-destructive'
                )}
              />
              <span>{t('Runway')}</span>
              <span className='text-foreground tabular-nums'>{runway}</span>
            </div>
            {wallet && (
              <Button
                size='sm'
                variant='outline'
                className='text-primary mt-auto h-8 w-full justify-between text-xs'
                render={<Link to='/wallet' />}
              >
                {t('Wallet')}
                <ArrowUpRight data-icon='inline-end' />
              </Button>
            )}
          </StaggerItem>
        )}
        {items.map(({ style, query, ...item }) => (
          <StaggerItem
            key={item.title}
            className={cn(
              'console-metric overview-metric-card flex min-w-0 flex-col rounded-xl border p-3 sm:p-4',
              style
            )}
          >
            <StatCard
              {...item}
              description={
                query.isError && !query.data
                  ? t('Failed to load data')
                  : item.description
              }
              className='[&_p]:text-muted-foreground flex-1 gap-2 sm:min-h-0 sm:gap-2 [&_.font-metric]:text-2xl sm:[&_.font-metric]:text-[30px]'
              sparkline={
                query.data && item.sparkline.some(Boolean)
                  ? item.sparkline
                  : undefined
              }
              sparklineVariant='line'
              loading={query.isPending}
              error={query.isError && !query.data}
            />
          </StaggerItem>
        ))}
      </StaggerContainer>
    </section>
  )
}
