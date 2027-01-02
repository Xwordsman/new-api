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
import {
  Activity,
  RefreshCw,
  Search,
  ShieldCheck,
  TicketCheck,
} from 'lucide-react'
import { memo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import {
  DataTablePagination,
  DataTableView,
  MobileCardList,
  useDataTable,
} from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Progress } from '@/components/ui/progress'
import { useMediaQuery } from '@/hooks/use-media-query'
import { toIntlLocale } from '@/i18n/languages'
import { formatUSDAmount } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { beijingDate, formatDateTimeObject } from '@/lib/time'

import {
  getCouponReport,
  kinds,
  type ClaimRow,
  type CouponReport,
  type ReportFilters,
  type ReportView,
  type UsageRow,
} from './api'
import { useRuleLabels } from './use-rule-labels'

type Props = { adminId: number; unit: number }
type Row = ClaimRow | UsageRow
const firstPage = { pageIndex: 0, pageSize: 10 }

function useReportControls(view: ReportView) {
  const defaults = {
    days: view === 'claims' ? '' : '7',
    kind: '',
    state: '',
    search: '',
  }
  const [filters, setFilters] = useState(defaults)
  const [draft, setDraft] = useState('')
  const [pagination, setPagination] = useState(firstPage)

  function apply(changes: Partial<ReportFilters>) {
    setPagination(firstPage)
    const search = changes.search ?? draft.trim()
    setFilters({ ...filters, ...changes, search })
    setDraft(search)
  }
  return {
    view,
    filters,
    draft,
    setDraft,
    pagination,
    setPagination,
    apply,
    defaults,
  }
}

function AdminReports(props: Props) {
  const claims = useReportControls('claims')
  const usage = useReportControls('usage')
  function inspect(id: number) {
    usage.apply({ ...usage.defaults, days: '90', search: `#${id}` })
    const target = document.querySelector<HTMLElement>('#benefit-usage')
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: 'start' })
  }
  return (
    <>
      <ReportPanel {...props} controls={claims} inspect={inspect} />
      <ReportPanel {...props} controls={usage} />
    </>
  )
}

export default memo(AdminReports)

type PanelProps = Props & {
  controls: ReturnType<typeof useReportControls>
  inspect?: (id: number) => void
}

function ReportPanel({ adminId, unit, controls, inspect }: PanelProps) {
  const { t, i18n } = useTranslation()
  const labels = useRuleLabels()
  const {
    view,
    filters,
    draft,
    setDraft,
    pagination,
    setPagination,
    apply,
    defaults,
  } = controls
  const isClaims = view === 'claims'
  const title = isClaims
    ? t('Sitewide coupon claims')
    : t('Sitewide coupon usage')
  const states: Record<string, string> = isClaims
    ? {
        ready: t('Awaiting activation'),
        queued: t('Queued'),
        active: t('In effect'),
        used: t('Used up'),
        expired: t('Expired'),
        revoked: t('Revoked'),
      }
    : {
        settled: t('Settled'),
        reserved: t('Pending settlement'),
        refunded: t('Reservation released'),
      }
  const query = useQuery({
    queryKey: ['benefits', 'admin', adminId, view, filters, pagination],
    queryFn: () =>
      getCouponReport(
        view,
        filters,
        pagination.pageIndex + 1,
        pagination.pageSize
      ),
    gcTime: 0,
    retry: false,
  })
  const rows: Row[] = query.data?.items ?? []
  const mobile = useMediaQuery('(max-width: 880px)')
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  function money(quota: number) {
    return formatUSDAmount(quota / unit, {
      minimumFractionDigits: 2,
      digitsSmall: 6,
      digitsLarge: 6,
      abbreviate: false,
      locale,
    })
  }

  const columns: ColumnDef<Row>[] = [
    {
      id: 'user',
      header: t('User'),
      meta: { mobileTitle: true },
      cell: ({ row: { original: row } }) => (
        <>
          <strong className='block max-w-40 truncate' title={row.username}>
            {row.username || t('Deleted user')}
          </strong>
          <small>UID {row.owner}</small>
        </>
      ),
    },
    {
      id: 'coupon',
      header: t('Coupon source'),
      cell: ({ row: { original: row } }) => (
        <>
          <div>
            {labels[row.kind]} · #{row.id}
          </div>
          <small>
            {row.ratio}×
            {'hours' in row && (
              <>
                {' '}
                · {formatNumber(row.hours, locale)} {t('hours')}
              </>
            )}
            {'friend' in row && row.friend > 0 && (
              <>
                {' '}
                · {t('Invitee')} UID {row.friend}
              </>
            )}
          </small>
        </>
      ),
    },
    {
      id: 'time',
      header: isClaims ? t('Claimed at') : t('Request time'),
      cell: ({ row: { original: row } }) => {
        const date = beijingDate(
          'claimedAt' in row ? row.claimedAt : row.started
        )
        return date ? formatDateTimeObject(date) : '—'
      },
    },
    {
      id: 'state',
      header: t('Status'),
      meta: { mobileBadge: true },
      cell: ({ row: { original: row } }) => (
        <Badge variant='outline' data-status={row.state}>
          {states[row.state]}
        </Badge>
      ),
    },
  ]
  if (inspect) {
    columns.push(
      {
        id: 'used',
        header: t('List price used / cap'),
        cell: ({ row: { original: row } }) =>
          'used' in row && (
            <div className='grid gap-1'>
              <span>
                {money(row.used)} / {money(row.limit)}
              </span>
              <Progress
                max={row.limit}
                value={Math.min(row.used, row.limit)}
                aria-label={t('List price used / cap')}
              />
            </div>
          ),
      },
      {
        id: 'actions',
        header: t('Details'),
        cell: ({ row }) => (
          <Button
            className='text-link'
            variant='link'
            size='sm'
            onClick={() => inspect(row.original.id)}
          >
            {t('View usage')}
          </Button>
        ),
      }
    )
  } else {
    columns.push(
      {
        id: 'original',
        header: t('List price'),
        cell: ({ row: { original: row } }) =>
          row.state === 'settled' ? money(row.original) : '—',
      },
      {
        id: 'charged',
        header: t('After discount'),
        cell: ({ row: { original: row } }) =>
          row.state === 'settled' ? money(row.charged) : '—',
      },
      {
        id: 'request',
        header: t('Request ID'),
        cell: ({ row: { original: row } }) =>
          'requestId' in row && (
            <div className='flex items-center gap-1'>
              <code className='max-w-24 truncate' title={row.requestId}>
                {row.requestId}
              </code>
              <CopyButton
                value={row.requestId}
                aria-label={t('Copy request ID')}
              />
            </div>
          ),
      }
    )
  }
  const { table } = useDataTable({
    data: rows,
    columns,
    getRowId: (row) => ('requestId' in row ? row.requestId : String(row.id)),
    totalCount: query.data?.total ?? 0,
    pagination,
    onPaginationChange: setPagination,
    manualPagination: true,
    manualFiltering: true,
    enableSorting: false,
  })
  const searchLabel = t('Username, user ID or #coupon ID')
  return (
    <section
      className='panel benefit-report'
      id={`benefit-${view}`}
      aria-label={title}
      tabIndex={-1}
      aria-busy={query.isFetching}
    >
      <div className='between'>
        <h2>
          {isClaims ? <TicketCheck /> : <Activity />}
          {title}
          <Badge variant='outline' className='gap-1'>
            <ShieldCheck />
            {t('Admins only')}
          </Badge>
        </h2>
        <Button
          size='sm'
          variant='outline'
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw />
          {t('Refresh')}
        </Button>
      </div>
      <p>
        {isClaims
          ? t(
              'By claim time (UTC+8). Activated includes queued coupons. Usage is cumulative for each coupon.'
            )
          : t(
              'By request time (UTC+8), up to 90 days. Only settled requests count toward usage and charges.'
            )}
      </p>
      <form
        className='report-filters'
        onSubmit={(event) => {
          event.preventDefault()
          apply({ search: draft.trim() })
        }}
      >
        <NativeSelect
          aria-label={t('Time range')}
          value={filters.days}
          onChange={(event) => apply({ days: event.target.value })}
        >
          {isClaims && (
            <NativeSelectOption value=''>
              {t('No time limit')}
            </NativeSelectOption>
          )}
          <NativeSelectOption value='1'>{t('Today')}</NativeSelectOption>
          <NativeSelectOption value='7'>{t('Last 7 days')}</NativeSelectOption>
          <NativeSelectOption value='30'>
            {t('Last 30 days')}
          </NativeSelectOption>
          <NativeSelectOption value='90'>
            {t('Last 90 days')}
          </NativeSelectOption>
        </NativeSelect>
        <NativeSelect
          aria-label={t('Coupon source')}
          value={filters.kind}
          onChange={(event) => apply({ kind: event.target.value })}
        >
          <NativeSelectOption value=''>{t('All sources')}</NativeSelectOption>
          {kinds.map((kind) => (
            <NativeSelectOption key={kind} value={kind}>
              {labels[kind]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label={t('Status')}
          value={filters.state}
          onChange={(event) => apply({ state: event.target.value })}
        >
          <NativeSelectOption value=''>{t('All statuses')}</NativeSelectOption>
          {Object.entries(states).map(([state, label]) => (
            <NativeSelectOption key={state} value={state}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <div className='flex min-w-0 flex-1 gap-2'>
          <Input
            type='search'
            aria-label={searchLabel}
            placeholder={searchLabel}
            value={draft}
            maxLength={64}
            onChange={(event) => {
              const value = event.target.value
              if (!value && filters.search) apply({ search: '' })
              else setDraft(value)
            }}
          />
          <Button type='submit' className='primary'>
            <Search />
            {t('Search')}
          </Button>
        </div>
        <Button type='button' variant='ghost' onClick={() => apply(defaults)}>
          {t('Reset')}
        </Button>
      </form>
      {query.isPending && <LoadingState className='min-h-48' />}
      {query.isError && <ErrorState onRetry={() => void query.refetch()} />}
      {query.isSuccess && (
        <>
          <ReportMetrics data={query.data} locale={locale} money={money} />
          {mobile ? (
            <MobileCardList
              table={table}
              emptyTitle={t('No matching records')}
            />
          ) : (
            <DataTableView
              table={table}
              emptyContent={
                <EmptyState
                  className='min-h-36'
                  title={t('No matching records')}
                />
              }
            />
          )}
          <DataTablePagination table={table} compact />
        </>
      )}
    </section>
  )
}

function ReportMetrics({
  data,
  locale,
  money,
}: {
  data: CouponReport
  locale: string | undefined
  money: (quota: number) => string
}) {
  const { t } = useTranslation()
  const metrics =
    'activated' in data
      ? [
          [t('Claimants'), formatNumber(data.users, locale)],
          [t('Coupons claimed'), formatNumber(data.total, locale)],
          [t('Activated'), formatNumber(data.activated, locale)],
          [t('Coupons with spend'), formatNumber(data.consumed, locale)],
        ]
      : [
          [t('Coupon users'), formatNumber(data.users, locale)],
          [t('Coupons with spend'), formatNumber(data.consumed, locale)],
          [t('Settled requests'), formatNumber(data.settled, locale)],
          [t('List price'), money(data.original)],
          [t('After discount'), money(data.charged)],
          [t('Savings'), money(data.original - data.charged)],
        ]
  return (
    <dl className='report-metrics' aria-live='polite'>
      {metrics.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
