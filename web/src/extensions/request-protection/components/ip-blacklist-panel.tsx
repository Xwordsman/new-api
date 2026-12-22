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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  StaticDataTable,
  type StaticDataTableColumn,
} from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatTimestamp } from '@/lib/format'

import { getIPBlacklist } from '../api'
import type { IPBlock } from '../types'
import { IPBlockDialog } from './ip-block-dialog'
import { ProtectionPagination } from './protection-pagination'
import { AuditPanel } from './restrictions-panel'

export function IPBlacklistPanel() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [dialog, setDialog] = useState<
    'add' | { address: string; revision: number } | null
  >(null)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const query = useQuery({
    queryKey: ['request-protection', 'ip-blacklist'],
    queryFn: getIPBlacklist,
    refetchInterval: 30000,
  })
  const term = search.trim().toLowerCase()
  const items = (query.data?.items ?? []).filter(
    (item) =>
      item.address.includes(term) || item.reason?.toLowerCase().includes(term)
  )
  const currentPage = Math.min(page, Math.max(1, Math.ceil(items.length / 20)))
  const columns: StaticDataTableColumn<IPBlock>[] = [
    {
      id: 'address',
      header: t('IP address'),
      cell: (row) => <span className='font-mono'>{row.address}</span>,
    },
    {
      id: 'reason',
      header: t('Reason'),
      cell: (row) => (
        <span className='block max-w-64 break-words whitespace-normal'>
          {row.reason || '—'}
        </span>
      ),
    },
    {
      id: 'created',
      header: t('Created At'),
      cell: (row) => formatTimestamp(row.created_at),
    },
    {
      id: 'expires',
      header: t('Expires at'),
      cell: (row) =>
        row.expires_at ? formatTimestamp(row.expires_at) : t('Never expires'),
    },
    {
      id: 'hits',
      header: t('Blocked requests'),
      cell: (row) => formatNumber(row.hits, locale),
    },
    {
      id: 'last',
      header: t('Last blocked'),
      cell: (row) =>
        row.last_hit ? (
          <div>
            {formatTimestamp(row.last_hit)}
            {row.last_route && (
              <div className='text-muted-foreground font-mono text-xs'>
                {row.last_route}
              </div>
            )}
          </div>
        ) : (
          '—'
        ),
    },
    {
      id: 'action',
      header: t('Actions'),
      cell: (row) => (
        <Button
          size='sm'
          variant='outline'
          onClick={() => {
            if (query.data) {
              setDialog({ address: row.address, revision: query.data.revision })
            }
          }}
        >
          {t('Unblock IP')}
        </Button>
      ),
    },
  ]
  return (
    <div className='min-w-0 space-y-4'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <Input
          type='search'
          className='w-full sm:max-w-xs'
          value={search}
          aria-label={t('Search by IP or reason')}
          placeholder={t('Search by IP or reason')}
          onChange={(event) => {
            setSearch(event.target.value)
            setPage(1)
          }}
        />
        <div className='flex gap-2'>
          <Button
            variant='outline'
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {t('Refresh')}
          </Button>
          <Button
            disabled={!query.data || query.isError}
            onClick={() => setDialog('add')}
          >
            {t('Block IP')}
          </Button>
        </div>
      </div>
      {query.isPending && <LoadingState />}
      {query.isError && <ErrorState onRetry={() => void query.refetch()} />}
      {query.data && !query.isError && (
        <>
          <StaticDataTable
            columns={columns}
            data={items.slice((currentPage - 1) * 20, currentPage * 20)}
            getRowKey={(row) => row.address}
            emptyContent={
              <EmptyState
                title={term ? t('No results found') : t('No active IP blocks')}
              />
            }
          />
          {items.length > 20 && (
            <ProtectionPagination
              page={currentPage}
              total={items.length}
              onChange={setPage}
            />
          )}
          <p className='text-muted-foreground text-xs'>
            {t('Block statistics cover this server since its last restart.')}
          </p>
        </>
      )}
      <Collapsible>
        <CollapsibleTrigger render={<Button variant='outline' />}>
          {t('Audit log')}
        </CollapsibleTrigger>
        <CollapsibleContent className='pt-4'>
          <AuditPanel ipOnly />
        </CollapsibleContent>
      </Collapsible>
      {dialog && (
        <IPBlockDialog
          remove={dialog === 'add' ? undefined : dialog}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  )
}
