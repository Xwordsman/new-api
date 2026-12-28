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
import {
  hashKey,
  useQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import type { ColumnDef, PaginationState } from '@tanstack/react-table'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTablePage, useDataTable } from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { UserInfoDialog } from '@/features/usage-logs/components/dialogs/user-info-dialog'
import { useMediaQuery } from '@/hooks'

import {
  read,
  review,
  type RecordView,
  type RiskUser,
  type Row,
  type Session,
  type Settings,
} from './api'
import { Value } from './labels'
import { useRecordColumns } from './record-columns'
import { RecordDetails } from './record-details'
import { RecordFilterBar, type RecordFilters } from './record-filters'

interface RecordsProps {
  view: RecordView
  settings?: Settings
  canRelease: boolean
  accessKey: string
}

export function Records(props: RecordsProps) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [filters, setFilters] = useState<RecordFilters>(
    props.view === 'upstream' ? { grouped: true } : {}
  )
  const [selected, select] = useState(0)
  const [userId, setUserId] = useState<number | null>(null)
  const [change, setChange] = useState<{ id: number; action: string }>()
  const update = useMutation({
    mutationFn: review,
    onSuccess: async () => {
      setChange(undefined)
      select(0)
      await client.invalidateQueries({ queryKey: ['session-moderation'] })
    },
  })
  const columns = useRecordColumns({
    canRelease: props.canRelease,
    grouped: !!filters.grouped,
    onUser: setUserId,
    onDetails: select,
    onRelease: (id) => setChange({ id, action: 'release' }),
  })
  const tableProps = { ...props, filters, setFilters }
  return (
    <>
      {props.view === 'users' && (
        <RecordTable {...tableProps} columns={columns.users} />
      )}
      {props.view === 'sessions' && (
        <RecordTable {...tableProps} columns={columns.sessions} />
      )}
      {(props.view === 'records' || props.view === 'upstream') && (
        <>
          {props.settings && !props.settings.store_excerpts && (
            <p className='text-muted-foreground text-sm'>
              {t(
                'Excerpts are off. Enable them in Settings → Restrictions to see future request content.'
              )}
            </p>
          )}
          <RecordTable {...tableProps} columns={columns.events} />
        </>
      )}
      {selected > 0 && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) select(0)
          }}
          title={`${t('Details')} #${selected}`}
        >
          <RecordDetails
            id={selected}
            settings={props.settings}
            accessKey={props.accessKey}
            onUser={setUserId}
            onReview={(action) => setChange({ id: selected, action })}
          />
        </Dialog>
      )}
      {userId !== null && (
        <UserInfoDialog
          userId={userId}
          open
          onOpenChange={(open) => {
            if (!open) setUserId(null)
          }}
        />
      )}
      <ConfirmDialog
        open={!!change}
        onOpenChange={(open) => {
          if (!open) setChange(undefined)
        }}
        title={t('Confirm')}
        desc={
          <>
            <Value code={change?.action ?? ''} /> #{change?.id}
          </>
        }
        isLoading={update.isPending}
        handleConfirm={() => {
          if (change) update.mutate(change)
        }}
      />
    </>
  )
}

const emptyRows: never[] = []
const eventColumnVisibility = {
  group_name: false,
  token_id: false,
  channel_id: false,
  mode: false,
  source: false,
  confidence: false,
}

function RecordTable<T extends Row | RiskUser | Session>(
  props: RecordsProps & {
    columns: ColumnDef<T>[]
    filters: RecordFilters
    setFilters: (filters: RecordFilters) => void
  }
) {
  const { t } = useTranslation()
  const isMobile = useMediaQuery('(max-width: 640px)')
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20,
  })
  const params = {
    ...props.filters,
    view: props.view,
    p: pagination.pageIndex + 1,
    page_size: pagination.pageSize,
  }
  const query = useQuery({
    queryKey: ['session-moderation', props.accessKey, 'records', params],
    queryFn: () => read<{ items: T[]; total: number }>('/records', params),
    staleTime: 0,
    gcTime: 0,
  })
  const { table } = useDataTable({
    columns: props.columns,
    data: query.isError ? emptyRows : (query.data?.items ?? emptyRows),
    getRowId: (row) => String('id' in row ? row.id : row.user_id),
    totalCount: query.isError ? 0 : (query.data?.total ?? 0),
    pagination,
    onPaginationChange: (updater) => {
      setPagination((current) => {
        const next = typeof updater === 'function' ? updater(current) : updater
        return next.pageSize === current.pageSize
          ? next
          : { ...next, pageIndex: 0 }
      })
    },
    ensurePageInRange: (pages) => {
      if (query.isSuccess && pagination.pageIndex >= Math.max(1, pages)) {
        setPagination({ ...pagination, pageIndex: Math.max(0, pages - 1) })
      }
    },
    enableRowSelection: false,
    enableSorting: false,
    manualFiltering: true,
    manualPagination: true,
    initialColumnVisibility:
      props.view === 'records' || props.view === 'upstream'
        ? eventColumnVisibility
        : undefined,
    columnVisibilityStorageKey: `session-moderation:${props.view}:column-visibility`,
  })
  return (
    <DataTablePage
      table={table}
      columns={props.columns}
      isLoading={query.isPending}
      isFetching={query.isFetching}
      emptyTitle={query.isError ? t('Failed to load logs') : t('No records')}
      emptyAction={
        query.isError ? (
          <Button variant='outline' onClick={() => void query.refetch()}>
            {t('Retry')}
          </Button>
        ) : undefined
      }
      mobile={
        query.isError ? (
          <ErrorState onRetry={() => void query.refetch()} />
        ) : undefined
      }
      showPagination={!query.isError}
      compactPagination={isMobile}
      applyHeaderSize
      pinnedColumns={[{ columnId: 'actions', side: 'right' }]}
      getColumnClassName={() => 'py-2'}
      tableClassName='[&_[data-slot=table]]:text-[13px] [&_[data-slot=table]_td]:text-[13px] [&_[data-slot=table]_td_*]:text-[13px] [&_[data-slot=table]_th]:text-[13px] [&_[data-slot=table]_th_*]:text-[13px]'
      toolbar={
        <RecordFilterBar
          table={table}
          view={props.view}
          settings={props.settings}
          isFetching={query.isFetching}
          applied={props.filters}
          onApply={(filters) => {
            if (
              pagination.pageIndex === 0 &&
              hashKey([filters]) === hashKey([props.filters])
            ) {
              void query.refetch()
              return
            }
            props.setFilters(filters)
            setPagination({ ...pagination, pageIndex: 0 })
          }}
        />
      }
    />
  )
}
