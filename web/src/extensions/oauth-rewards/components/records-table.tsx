import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery } from '@tanstack/react-query'
import { getCoreRowModel, useReactTable } from '@tanstack/react-table'
import dayjs from 'dayjs'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { DataTablePagination, StaticDataTable } from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { toIntlLocale } from '@/i18n/languages'
import { formatUSDAmount } from '@/lib/currency'

import { REWARD_QUERY_KEY, getRewardRecords } from '../api'
import { rewardFiltersSchema } from '../lib/schema'
import type { RecordFilters, RewardProvider, RewardRecord } from '../types'
import { RewardReviewDialog } from './review-dialog'

const EMPTY_FILTERS: RecordFilters = {
  state: '',
  provider_key: '',
  user_id: '',
}

export function RewardRecordsTable(props: { providers: RewardProvider[] }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 })
  const [review, setReview] = useState<{
    record: RewardRecord
    approve: boolean
  } | null>(null)
  const form = useForm<RecordFilters>({
    resolver: zodResolver(rewardFiltersSchema),
    defaultValues: EMPTY_FILTERS,
  })
  const query = useQuery({
    queryKey: [...REWARD_QUERY_KEY, 'records', filters, pagination.pageIndex],
    queryFn: () => getRewardRecords(filters, pagination.pageIndex + 1),
  })
  const rows = query.data?.items ?? []
  const table = useReactTable({
    data: rows,
    columns: [],
    rowCount: query.data?.total ?? 0,
    state: { pagination },
    onPaginationChange: setPagination,
    manualPagination: true,
    getCoreRowModel: getCoreRowModel(),
  })
  function applyFilters(values: RecordFilters) {
    if (
      pagination.pageIndex === 0 &&
      Object.entries(values).every(
        ([key, value]) => filters[key as keyof RecordFilters] === value
      )
    ) {
      void query.refetch()
      return
    }
    setFilters(values)
    setPagination({ pageIndex: 0, pageSize: 20 })
  }
  return (
    <div className='space-y-4'>
      <Form {...form}>
        <form
          className='flex flex-wrap items-start gap-2'
          onSubmit={form.handleSubmit(applyFilters)}
        >
          <FormField
            control={form.control}
            name='provider_key'
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <NativeSelect {...field} aria-label={t('Third-party login')}>
                    <NativeSelectOption value=''>
                      {t('All providers')}
                    </NativeSelectOption>
                    {props.providers.map((provider) => (
                      <NativeSelectOption
                        key={provider.provider_key}
                        value={provider.provider_key}
                      >
                        {provider.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </FormControl>
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='state'
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <NativeSelect {...field} aria-label={t('Reward status')}>
                    <NativeSelectOption value=''>
                      {t('All statuses')}
                    </NativeSelectOption>
                    <NativeSelectOption value='pending'>
                      {t('Pending review')}
                    </NativeSelectOption>
                    <NativeSelectOption value='credited'>
                      {t('Credited')}
                    </NativeSelectOption>
                    <NativeSelectOption value='rejected'>
                      {t('Rejected')}
                    </NativeSelectOption>
                  </NativeSelect>
                </FormControl>
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='user_id'
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <Input
                    {...field}
                    inputMode='numeric'
                    className='w-36'
                    placeholder={t('User ID')}
                    aria-label={t('User ID')}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <Button type='submit' variant='outline'>
            {t('Search')}
          </Button>
          <Button
            type='button'
            variant='ghost'
            onClick={() => {
              form.reset(EMPTY_FILTERS)
              applyFilters(EMPTY_FILTERS)
            }}
          >
            {t('Reset')}
          </Button>
        </form>
      </Form>
      {query.isPending && <LoadingState className='min-h-48' />}
      {query.isError && <ErrorState onRetry={() => void query.refetch()} />}
      {query.isSuccess && (
        <div className='space-y-4' aria-busy={query.isFetching}>
          <StaticDataTable<RewardRecord>
            data={rows}
            getRowKey={(record) => record.user_id}
            tableClassName='min-w-[1160px]'
            emptyContent={
              <EmptyState
                title={t('No signup rewards found')}
                description={t(
                  'New third-party signup rewards will appear here. Existing accounts are not rewarded retroactively.'
                )}
              />
            }
            columns={[
              {
                id: 'user',
                header: t('User'),
                cell: (record) => (
                  <div>
                    <div className='font-medium'>
                      #{record.user_id} {record.username}
                    </div>
                    <div className='text-muted-foreground text-xs'>
                      {record.display_name}
                    </div>
                  </div>
                ),
              },
              {
                id: 'provider',
                header: t('Third-party login'),
                cell: (record) => record.provider_name,
              },
              {
                id: 'amount',
                header: t('Reward amount (USD)'),
                cell: (record) =>
                  formatUSDAmount(Number(record.amount_usd), {
                    digitsLarge: 6,
                    digitsSmall: 6,
                    abbreviate: false,
                    locale,
                  }),
              },
              {
                id: 'state',
                header: t('Reward status'),
                cell: (record) => {
                  const labels = {
                    pending: t('Pending review'),
                    credited: t('Credited'),
                    rejected: t('Rejected'),
                  }
                  return (
                    <Badge
                      variant={
                        record.state === 'pending' ? 'secondary' : 'outline'
                      }
                    >
                      {labels[record.state]}
                    </Badge>
                  )
                },
              },
              {
                id: 'risk',
                header: t('Risk reason'),
                cellClassName: 'max-w-64 whitespace-normal break-words',
                cell: (record) => record.risk_reason || '—',
              },
              {
                id: 'created',
                header: t('Registration time'),
                cell: (record) =>
                  dayjs.unix(record.created_at).format('YYYY-MM-DD HH:mm:ss'),
              },
              {
                id: 'credited',
                header: t('Credited at'),
                cell: (record) =>
                  record.credited_at
                    ? dayjs
                        .unix(record.credited_at)
                        .format('YYYY-MM-DD HH:mm:ss')
                    : '—',
              },
              {
                id: 'review',
                header: t('Review details'),
                cellClassName: 'max-w-64 whitespace-normal break-words',
                cell: (record) =>
                  record.reviewed_at ? (
                    <div>
                      <div>
                        #{record.reviewed_by} ·{' '}
                        {dayjs
                          .unix(record.reviewed_at)
                          .format('YYYY-MM-DD HH:mm:ss')}
                      </div>
                      <div className='text-muted-foreground text-xs'>
                        {record.review_reason}
                      </div>
                    </div>
                  ) : (
                    '—'
                  ),
              },
              {
                id: 'actions',
                header: t('Actions'),
                cell: (record) =>
                  record.state === 'pending' ? (
                    <div className='flex gap-2'>
                      <Button
                        size='sm'
                        variant='outline'
                        onClick={() => setReview({ record, approve: true })}
                      >
                        {t('Approve')}
                      </Button>
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() => setReview({ record, approve: false })}
                      >
                        {t('Reject')}
                      </Button>
                    </div>
                  ) : (
                    '—'
                  ),
              },
            ]}
          />
          <DataTablePagination table={table} compact />
        </div>
      )}
      {review && (
        <RewardReviewDialog
          record={review.record}
          approve={review.approve}
          onClose={() => setReview(null)}
        />
      )}
    </div>
  )
}
