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
import { History } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  DataTablePagination,
  StaticDataTable,
  useDataTable,
} from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { toIntlLocale } from '@/i18n/languages'

import { checkinCalendarDate, formatCheckinReward } from '../lib/format'
import type { CheckinDashboard } from '../types'

export function CheckinHistory({ data }: { data: CheckinDashboard }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' })
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long' })
  const month = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'long',
  })
  const { table } = useDataTable({
    data: data.records ?? [],
    columns: [],
    initialPagination: { pageIndex: 0, pageSize: 5 },
  })
  return (
    <Card
      role='region'
      aria-label={t('My check-in history')}
      data-card-hover='false'
      className='sm:p-6'
    >
      <CardHeader className='flex flex-wrap items-center justify-between gap-2 sm:px-0'>
        <CardTitle className='flex items-center gap-2'>
          <History aria-hidden='true' className='text-chart-1 size-5' />
          {t('My check-in history')}
        </CardTitle>
        <span className='text-muted-foreground text-xs tabular-nums'>
          {month.format(checkinCalendarDate(data.month))} ·{' '}
          {t('{{count}} days', { count: data.stats.month_checkins })} ·{' '}
          {formatCheckinReward(data.stats.month_quota, locale)}
        </span>
      </CardHeader>
      <CardContent className='space-y-4 sm:px-0'>
        {table.getRowCount() ? (
          <StaticDataTable
            tableClassName='table-fixed [&_th]:bg-muted/60 [&_td]:sm:px-4 [&_th]:sm:px-4'
            data={table.getRowModel().rows.map((row) => row.original)}
            getRowKey={(row) => row.checkin_date}
            columns={[
              {
                id: 'date',
                header: t('Check-in date'),
                className: 'w-[45%] sm:w-1/3 whitespace-normal',
                cellClassName: 'whitespace-normal wrap-anywhere',
                cell: (row) => (
                  <time dateTime={row.checkin_date}>
                    {date.format(checkinCalendarDate(row.checkin_date))}
                  </time>
                ),
              },
              {
                id: 'weekday',
                header: t('Weekday'),
                className: 'hidden sm:table-cell',
                cellClassName: 'hidden sm:table-cell text-muted-foreground',
                cell: (row) =>
                  weekday.format(checkinCalendarDate(row.checkin_date)),
              },
              {
                id: 'amount',
                header: t('Wallet credit'),
                className: 'text-right whitespace-normal',
                cellClassName:
                  'text-right text-teal-700 dark:text-teal-300 whitespace-normal wrap-anywhere tabular-nums',
                cell: (row) => (
                  <span>
                    {row.quota_awarded > 0 && '+'}
                    {formatCheckinReward(row.quota_awarded, locale)}
                  </span>
                ),
              },
            ]}
          />
        ) : (
          <EmptyState
            className='min-h-36'
            icon={History}
            title={t('No check-in records found')}
          />
        )}
        {table.getPageCount() > 1 && (
          <DataTablePagination table={table} compact />
        )}
      </CardContent>
    </Card>
  )
}
