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
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import {
  Banknote,
  CalendarDays,
  CircleDollarSign,
  ReceiptText,
} from 'lucide-react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ChartContainer, ChartTooltip } from '@/components/ui/chart'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { StatCard } from '@/features/dashboard/components/ui/stat-card'
import { toIntlLocale } from '@/i18n/languages'
import { formatCNYAmount } from '@/lib/currency'
import { formatNumber } from '@/lib/format'

import { getOrderOverview, ordersKey, type DateRange } from './api'

function revenueDates(period: string): DateRange {
  const day = new Date(Date.now() + 8 * 3600000)
  const end = day.toISOString().slice(0, 10)
  if (period === 'month') return { start: `${end.slice(0, 8)}01`, end }
  if (period === 'previous') {
    day.setUTCDate(0)
    const last = day.toISOString().slice(0, 10)
    return { start: `${last.slice(0, 8)}01`, end: last }
  }
  day.setUTCDate(day.getUTCDate() - Number(period) + 1)
  return { start: day.toISOString().slice(0, 10), end }
}

export function PaymentOverview({ onDay }: { onDay: (date: string) => void }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const gradient = useId()
  const [period, setPeriod] = useState('30')
  const [custom, setCustom] = useState(() => revenueDates('30'))
  const range = period === 'custom' ? custom : revenueDates(period)
  const valid = Boolean(
    range.start &&
    range.end &&
    range.start <= range.end &&
    Date.parse(range.end) - Date.parse(range.start) <= 365 * 86400000
  )
  const query = useQuery({
    queryKey: [...ordersKey, 'overview', range],
    queryFn: () => getOrderOverview(range),
    enabled: valid,
    placeholderData: keepPreviousData,
  })
  const data = query.data
  const money = (value: string | number) =>
    formatCNYAmount(Number(value), locale)
  const count = (value: number) => formatNumber(value, locale)
  const daily =
    data?.daily.map((day) => ({ ...day, revenue: Number(day.revenue) })) ?? []
  const metricClass = 'console-metric rounded-xl border bg-card p-4 shadow-xs'
  return (
    <div className='space-y-4'>
      {data && (
        <div className='grid gap-3 sm:grid-cols-2 xl:grid-cols-4'>
          <StatCard
            className={metricClass}
            title={t("Today's revenue")}
            value={money(data.today.revenue)}
            description={`${t('Yesterday')} · ${money(data.yesterday.revenue)}`}
            icon={Banknote}
            tone='accent-1'
          />
          <StatCard
            className={metricClass}
            title={t('Total revenue')}
            value={money(data.total.revenue)}
            description={`${t('Paying users')} · ${count(data.total.users)}`}
            icon={CircleDollarSign}
            tone='accent-2'
          />
          <StatCard
            className={metricClass}
            title={t("Today's orders")}
            value={count(data.today.count)}
            description={`${t('Paying users')} · ${count(data.today.users)}`}
            icon={CalendarDays}
            tone='accent-3'
          />
          <StatCard
            className={metricClass}
            title={t('Average order value')}
            value={money(data.total.average)}
            description={`${t('Paid orders')} · ${count(data.total.count)}`}
            icon={ReceiptText}
            tone='accent-1'
          />
        </div>
      )}
      <Card>
        <CardHeader className='flex flex-wrap items-center justify-between gap-2'>
          <CardTitle>{t('Daily revenue')}</CardTitle>
          <div className='flex flex-wrap items-center gap-2'>
            <NativeSelect
              aria-label={t('Date Range')}
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
            >
              {['7', '14', '30'].map((days) => (
                <NativeSelectOption key={days} value={days}>
                  {t('Last {{days}} days', { days })}
                </NativeSelectOption>
              ))}
              <NativeSelectOption value='month'>
                {t('Current month')}
              </NativeSelectOption>
              <NativeSelectOption value='previous'>
                {t('Last month')}
              </NativeSelectOption>
              <NativeSelectOption value='custom'>
                {t('Custom')}
              </NativeSelectOption>
            </NativeSelect>
            {period === 'custom' && (
              <>
                <Input
                  type='date'
                  className='w-36'
                  aria-label={t('Start date')}
                  value={custom.start}
                  max={custom.end}
                  onChange={(e) =>
                    setCustom({ ...custom, start: e.target.value })
                  }
                />
                <Input
                  type='date'
                  className='w-36'
                  aria-label={t('End date')}
                  value={custom.end}
                  min={custom.start}
                  onChange={(e) =>
                    setCustom({ ...custom, end: e.target.value })
                  }
                />
              </>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {!valid && <p role='alert'>{t('Select up to 366 days.')}</p>}
          {valid && (query.isPending || query.isPlaceholderData) && (
            <LoadingState className='min-h-72' />
          )}
          {query.isError && <ErrorState onRetry={() => void query.refetch()} />}
          {data && valid && !query.isPlaceholderData && (
            <ChartContainer
              config={{
                revenue: { label: t('Revenue'), color: 'var(--chart-1)' },
              }}
              className='aspect-auto h-[320px] w-full cursor-pointer'
            >
              <AreaChart
                data={daily}
                margin={{ right: 12, top: 12 }}
                onClick={(state) => {
                  const day = daily[Number(state.activeTooltipIndex)]
                  if (day && state.activeTooltipIndex != null) onDay(day.date)
                }}
              >
                <defs>
                  <linearGradient id={gradient} x1='0' x2='0' y1='0' y2='1'>
                    <stop
                      offset='0%'
                      stopColor='var(--color-revenue)'
                      stopOpacity={0.32}
                    />
                    <stop
                      offset='100%'
                      stopColor='var(--color-revenue)'
                      stopOpacity={0.02}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} strokeDasharray='4 4' />
                <XAxis
                  dataKey='date'
                  axisLine={false}
                  tickLine={false}
                  minTickGap={24}
                  tickMargin={10}
                  tickFormatter={(date: string) => date.slice(5)}
                />
                <YAxis
                  tickFormatter={(value) => money(value)}
                  width='auto'
                  axisLine={false}
                  tickLine={false}
                  tickMargin={8}
                />
                <ChartTooltip
                  content={({ active, label }) => {
                    const day = daily.find((item) => item.date === label)
                    if (!active || !day) return null
                    return (
                      <div className='bg-popover text-popover-foreground grid min-w-48 grid-cols-2 gap-2 rounded-lg border p-3 text-xs tabular-nums shadow-md'>
                        <strong className='col-span-2'>{day.date}</strong>
                        {t('Revenue')}
                        <strong className='text-end'>
                          {money(day.revenue)}
                        </strong>
                        {t('Paid orders')}
                        <span className='text-end'>{count(day.count)}</span>
                        {t('Paying users')}
                        <span className='text-end'>{count(day.users)}</span>
                        {t('Average order value')}
                        <span className='text-end'>{money(day.average)}</span>
                      </div>
                    )
                  }}
                />
                <Area
                  dataKey='revenue'
                  type='monotone'
                  stroke='var(--color-revenue)'
                  strokeWidth={2}
                  fill={`url(#${gradient})`}
                  dot={daily.length <= 14}
                  activeDot={{ r: 5 }}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ChartContainer>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
