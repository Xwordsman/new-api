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
import type { ColumnDef } from '@tanstack/react-table'
import { RotateCcw, Search } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { DataTablePage, useDataTable } from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { StatusBadge, type StatusBadgeProps } from '@/components/status-badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { UserInfoButton } from '@/components/user-info-button'
import { UserInfoDialog } from '@/features/usage-logs/components/dialogs/user-info-dialog'
import {
  getPaymentMethodName,
  PAYMENT_METHOD_NAMES,
} from '@/features/wallet/lib/billing'
import { toIntlLocale } from '@/i18n/languages'
import { formatCNYAmount } from '@/lib/currency'
import { formatNumber, formatQuota } from '@/lib/format'
import { cn } from '@/lib/utils'

import { getOrders, ordersKey, type Filters, type Order } from './api'

const emptyOrders: Order[] = []
const emptyFilters: Filters = {
  start: '',
  end: '',
  order: '',
  user: '',
  method: '',
  status: '',
  min: '',
  max: '',
}

// Use the same UTC+8 day as the overview even for administrators abroad.
function orderTime(seconds: number) {
  if (!seconds) return '—'
  return new Date((seconds + 8 * 3600) * 1000)
    .toISOString()
    .slice(0, 19)
    .replace('T', ' ')
}

export function OrderList(props: { day: string; onResetDay: () => void }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [filters, setFilters] = useState<Filters>({
    ...emptyFilters,
    start: props.day,
    end: props.day,
    status: props.day ? 'paid' : '',
  })
  const [draft, setDraft] = useState(filters)
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 })
  const [userId, setUserId] = useState<number | null>(null)
  const [details, setDetails] = useState<Order | null>(null)
  const query = useQuery({
    queryKey: [...ordersKey, 'list', filters, pagination],
    queryFn: () =>
      getOrders({
        ...filters,
        p: pagination.pageIndex + 1,
        page_size: pagination.pageSize,
      }),
  })
  const statuses: Record<
    string,
    { label: string; variant: StatusBadgeProps['variant'] }
  > = {
    success: { label: t('Paid'), variant: 'success' },
    pending: { label: t('Pending payment'), variant: 'warning' },
    partial: { label: t('Partially refunded'), variant: 'amber' },
    refunded: { label: t('Refunded'), variant: 'neutral' },
    unpriced: { label: t('Awaiting valuation'), variant: 'info' },
    expired: { label: t('Expired'), variant: 'neutral' },
    failed: { label: t('Failed'), variant: 'danger' },
  }
  const sources = {
    redemption: t('Sale-code redemption'),
    topup: t('Wallet recharge'),
    subscription: t('Subscription payment'),
  }
  const methods = {
    ...PAYMENT_METHOD_NAMES,
    creem: 'Creem',
    waffo_pancake: 'Waffo Pancake',
    redemption: sources.redemption,
  }
  const methodName = (method: string) => getPaymentMethodName(method, t)
  const net = (row: Order) =>
    row.net === null ? '—' : formatCNYAmount(Number(row.net), locale)
  const amount = (value: string, currency: string) => {
    if (!value) return '—'
    if (currency === 'CNY') return formatCNYAmount(Number(value), locale)
    return [formatNumber(Number(value), locale), currency].join(' ').trim()
  }
  const statusBadge = (status: string) => (
    <StatusBadge
      variant={statuses[status]?.variant ?? 'neutral'}
      label={statuses[status]?.label ?? status}
      showDot
      copyable={false}
    />
  )
  const columns: ColumnDef<Order>[] = [
    {
      id: 'time',
      header: t('Time'),
      size: 170,
      cell: ({ row }) => (
        <time className='tabular-nums'>{orderTime(row.original.time)}</time>
      ),
    },
    {
      id: 'id',
      header: t('Order ID'),
      size: 80,
      cell: ({ row }) => <span className='font-mono'>{row.original.id}</span>,
    },
    {
      id: 'trade',
      header: t('Order number'),
      size: 220,
      cell: ({ row }) => (
        <span className='inline-flex items-center gap-1 font-mono text-xs'>
          <span className='max-w-44 truncate' title={row.original.trade_no}>
            {row.original.trade_no}
          </span>
          <CopyButton className='size-6' value={row.original.trade_no} />
        </span>
      ),
    },
    {
      id: 'user',
      header: t('User'),
      size: 140,
      cell: ({ row }) =>
        row.original.username ? (
          <UserInfoButton
            username={row.original.username}
            onView={() => setUserId(row.original.user_id)}
          />
        ) : (
          row.original.user_id
        ),
    },
    {
      id: 'source',
      header: t('Payment source'),
      size: 110,
      cell: ({ row }) => sources[row.original.source],
    },
    {
      id: 'amount',
      header: t('Amount'),
      size: 90,
      cell: ({ row }) => amount(row.original.amount, row.original.currency),
    },
    {
      id: 'net',
      header: t('Net revenue'),
      size: 90,
      cell: ({ row }) => (
        <span className='font-medium tabular-nums'>{net(row.original)}</span>
      ),
    },
    {
      id: 'status',
      header: t('Status'),
      size: 100,
      cell: ({ row }) => statusBadge(row.original.status),
    },
    {
      id: 'actions',
      header: t('Actions'),
      cell: ({ row }) => (
        <Button
          variant='outline'
          size='sm'
          onClick={() => setDetails(row.original)}
        >
          {t('Details')}
        </Button>
      ),
    },
  ]
  const { table } = useDataTable({
    columns,
    data: query.data?.items ?? emptyOrders,
    getRowId: (order) => order.trade_no,
    totalCount: query.data?.total ?? 0,
    pagination,
    onPaginationChange: setPagination,
    enableRowSelection: false,
    manualPagination: true,
    manualFiltering: true,
  })

  function applyFilters(next: Filters) {
    setFilters(next)
    setPagination({ ...pagination, pageIndex: 0 })
  }

  const retry = query.isError && (
    <Button size='sm' variant='outline' onClick={() => void query.refetch()}>
      {t('Retry')}
    </Button>
  )
  const toolbar = (
    <div className='shrink-0 space-y-2'>
      <form
        className='grid grid-cols-2 items-center gap-2 md:grid-cols-4 xl:flex xl:flex-wrap'
        onSubmit={(event) => {
          event.preventDefault()
          applyFilters(draft)
        }}
      >
        <Input
          className='xl:w-44'
          aria-label={t('Order number or ID')}
          placeholder={t('Order number or ID')}
          value={draft.order}
          onChange={(e) => setDraft({ ...draft, order: e.target.value })}
        />
        <Input
          className='xl:w-36'
          aria-label={t('User or ID')}
          placeholder={t('User or ID')}
          value={draft.user}
          onChange={(e) => setDraft({ ...draft, user: e.target.value })}
        />
        <NativeSelect
          className='w-full xl:w-auto'
          aria-label={t('Status')}
          value={draft.status}
          onChange={(e) => setDraft({ ...draft, status: e.target.value })}
        >
          <NativeSelectOption value=''>{t('All statuses')}</NativeSelectOption>
          <NativeSelectOption value='paid'>
            {t('Paid orders')}
          </NativeSelectOption>
          {Object.entries(statuses).map(([key, status]) => (
            <NativeSelectOption key={key} value={key}>
              {status.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect
          className='w-full xl:w-auto'
          aria-label={t('Payment Method')}
          value={draft.method}
          onChange={(e) => setDraft({ ...draft, method: e.target.value })}
        >
          <NativeSelectOption value=''>
            {t('Payment Method')}
          </NativeSelectOption>
          {Object.entries(methods).map(([key, label]) => (
            <NativeSelectOption key={key} value={key}>
              {t(label)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <Input
          type='date'
          className='xl:w-36'
          aria-label={t('Start date')}
          value={draft.start}
          max={draft.end}
          onChange={(e) => setDraft({ ...draft, start: e.target.value })}
        />
        <Input
          type='date'
          className='xl:w-36'
          aria-label={t('End date')}
          value={draft.end}
          min={draft.start}
          onChange={(e) => setDraft({ ...draft, end: e.target.value })}
        />
        <Input
          type='number'
          min='0'
          max={draft.max}
          step='0.01'
          className='xl:w-40'
          aria-label={t('Min net (CNY)')}
          placeholder={t('Min net (CNY)')}
          value={draft.min}
          onChange={(e) => setDraft({ ...draft, min: e.target.value })}
        />
        <Input
          type='number'
          min={draft.min || '0'}
          step='0.01'
          className='xl:w-40'
          aria-label={t('Max net (CNY)')}
          placeholder={t('Max net (CNY)')}
          value={draft.max}
          onChange={(e) => setDraft({ ...draft, max: e.target.value })}
        />
        <Button type='submit'>
          <Search />
          {t('Search')}
        </Button>
        <Button
          type='button'
          variant='outline'
          onClick={() => {
            setDraft(emptyFilters)
            applyFilters(emptyFilters)
            props.onResetDay()
          }}
        >
          <RotateCcw />
          {t('Reset')}
        </Button>
      </form>
      {query.isError && !!query.data?.items.length && (
        <Alert variant='destructive'>
          <AlertDescription className='flex items-center justify-between gap-2'>
            <span>{t('Failed to load data')}</span>
            {retry}
          </AlertDescription>
        </Alert>
      )}
      {query.data && (
        <p className='text-muted-foreground text-sm'>
          {t('Net revenue')}{' '}
          <strong className='text-foreground tabular-nums'>
            {formatCNYAmount(Number(query.data.revenue), locale)}
          </strong>
        </p>
      )}
    </div>
  )

  return (
    <div
      className='flex h-full min-h-128 flex-col md:min-h-96'
      aria-busy={query.isFetching}
    >
      <DataTablePage
        table={table}
        columns={columns}
        toolbar={toolbar}
        isLoading={query.isPending}
        isFetching={query.isFetching}
        emptyTitle={
          query.isError ? t('Failed to load data') : t('No orders found')
        }
        emptyDescription=''
        emptyAction={retry}
        showPagination={!!query.data}
        paginationInFooter={false}
        hideMobile
        className='h-auto flex-1'
        applyHeaderSize
        getColumnClassName={() => 'py-2'}
        tableClassName={cn(
          '[&_[data-slot=table]]:text-[13px] [&_[data-slot=table]_td]:text-[13px] [&_[data-slot=table]_td_*]:text-[13px] [&_[data-slot=table]_th]:text-[13px] [&_[data-slot=table]_th_*]:text-[13px]',
          // Center the empty state in the visible area of the wide table.
          '@container [&_td[colspan]]:h-32 [&_[data-slot=empty]]:sticky [&_[data-slot=empty]]:left-0 [&_[data-slot=empty]]:w-[100cqw]'
        )}
      />
      <UserInfoDialog
        key={userId}
        userId={userId}
        open={userId !== null}
        onOpenChange={(open) => {
          if (!open) setUserId(null)
        }}
      />
      {details && (
        <Dialog
          open
          title={t('Order details')}
          contentClassName='sm:max-w-lg'
          onOpenChange={(open) => {
            if (!open) setDetails(null)
          }}
        >
          <dl className='[&_dt]:text-muted-foreground grid grid-cols-[auto_1fr] gap-3 text-sm [&_dd]:text-right [&_dd]:break-all'>
            <dt>{t('Order ID')}</dt>
            <dd>{details.id}</dd>
            <dt>{t('Order number')}</dt>
            <dd className='font-mono'>{details.trade_no}</dd>
            <dt>{t('Time')}</dt>
            <dd>{orderTime(details.time)}</dd>
            <dt>{t('User')}</dt>
            <dd>
              {details.username} #{details.user_id}
            </dd>
            <dt>{t('Status')}</dt>
            <dd>{statusBadge(details.status)}</dd>
            <dt>{t('Payment source')}</dt>
            <dd>{sources[details.source]}</dd>
            <dt>{t('Payment Method')}</dt>
            <dd>
              {details.method === 'redemption'
                ? sources.redemption
                : methodName(details.method || details.provider || '—')}
            </dd>
            <dt>{t('Amount')}</dt>
            <dd>{amount(details.amount, details.currency)}</dd>
            <dt>{t('Cumulative refunded amount')}</dt>
            <dd>{amount(details.refunded, details.currency)}</dd>
            <dt>{t('Net revenue')}</dt>
            <dd className='font-semibold'>{net(details)}</dd>
            {details.quota !== null && (
              <>
                <dt>{t('Credited quota')}</dt>
                <dd>{formatQuota(details.quota)}</dd>
              </>
            )}
          </dl>
        </Dialog>
      )}
    </div>
  )
}
