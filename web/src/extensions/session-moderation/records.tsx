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
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { StaticDataTable } from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { formatTimestamp } from '@/lib/format'

import {
  read,
  review,
  simulate,
  type Settings,
  type Row,
  type RiskUser,
  type Session,
} from './api'
import { Verdict, Value } from './labels'
import { useLabels } from './use-labels'

export function Records({
  view,
  settings,
}: {
  view: 'users' | 'sessions' | 'records' | 'upstream'
  settings: Settings
}) {
  const { t } = useTranslation()
  const { number, labels } = useLabels()
  const client = useQueryClient()
  const [filters, setFilters] = useState({
    user: '',
    request_id: '',
    category: '',
    active: false,
    page: 1,
  })
  const [selected, select] = useState(0)
  const [change, setChange] = useState<{ id: number; action: string }>()
  const events = view === 'records' || view === 'upstream'
  const query = useQuery({
    queryKey: ['session-moderation', view, filters],
    queryFn: () =>
      read<Row[] | RiskUser[] | Session[]>('/records', { ...filters, view }),
  })
  const rows = query.data?.slice(0, 25) ?? []
  const update = useMutation({
    mutationFn: review,
    onSuccess: async () => {
      setChange(undefined)
      select(0)
      await client.invalidateQueries({ queryKey: ['session-moderation'] })
    },
  })
  function filter(patch: Partial<typeof filters>) {
    select(0)
    setFilters({ ...filters, page: 1, ...patch })
  }
  return (
    <div className='space-y-4'>
      <form
        className='flex flex-wrap items-center gap-2'
        onSubmit={(event) => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          filter({
            user: String(data.get('user') ?? ''),
            request_id: String(data.get('request_id') ?? ''),
            category: String(data.get('category') ?? ''),
          })
        }}
      >
        <Input
          className='w-36'
          name='user'
          type='number'
          min={1}
          aria-label={t('User ID')}
          placeholder={t('User ID')}
        />
        {events && (
          <>
            <Input
              className='w-64'
              name='request_id'
              aria-label={t('Request ID')}
              placeholder={t('Request ID')}
            />
            <NativeSelect name='category' aria-label={t('Category')}>
              <NativeSelectOption value=''>
                {t('All categories')}
              </NativeSelectOption>
              {Object.keys(settings.rules).map((code) => (
                <NativeSelectOption key={code} value={code}>
                  {labels[code]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </>
        )}
        {view === 'sessions' && (
          <Button
            type='button'
            variant={filters.active ? 'default' : 'outline'}
            aria-pressed={filters.active}
            onClick={() => filter({ active: !filters.active })}
          >
            {t('Active restrictions')}
          </Button>
        )}
        <Button type='submit'>{t('Search')}</Button>
        <Button
          variant='outline'
          type='button'
          onClick={() => void query.refetch()}
        >
          {t('Refresh')}
        </Button>
      </form>
      {query.isPending && <LoadingState />}
      {query.isError && <ErrorState onRetry={() => void query.refetch()} />}
      {query.isSuccess && view === 'users' && (
        <StaticDataTable
          data={rows as RiskUser[]}
          getRowKey={(r) => r.user_id}
          emptyContent={t('No data')}
          columns={[
            { id: 'user', header: t('User ID'), cell: (r) => r.user_id },
            {
              id: 'incidents',
              header: t('Requests'),
              cell: (r) => number(r.incidents),
            },
            {
              id: 'sessions',
              header: t('Sessions'),
              cell: (r) => number(r.sessions),
            },
            { id: 'keys', header: t('API Keys'), cell: (r) => number(r.keys) },
          ]}
        />
      )}
      {query.isSuccess && view === 'sessions' && (
        <StaticDataTable
          data={rows as Session[]}
          getRowKey={(r) => r.id}
          emptyContent={t('No data')}
          columns={[
            {
              id: 'scope',
              header: t('Scope'),
              cell: (r) => <Value code={r.scope} />,
            },
            {
              id: 'session',
              header: t('Session'),
              cell: (r) =>
                r.scope === 'session' ? (
                  <span title={r.id}>
                    {r.id.slice(0, 12)} ·{' '}
                    {r.reliable ? t('Session ID') : t('Sampling only')}
                  </span>
                ) : (
                  '—'
                ),
            },
            { id: 'user', header: t('User ID'), cell: (r) => r.user_id },
            { id: 'token', header: t('Key ID'), cell: (r) => r.token_id },
            {
              id: 'count',
              header: t('Requests'),
              cell: (r) => number(r.requests),
            },
            {
              id: 'next',
              header: t('Next review'),
              cell: (r) => number(r.next_check),
            },
            {
              id: 'last',
              header: t('Last seen'),
              cell: (r) => formatTimestamp(r.last_seen),
            },
            {
              id: 'expires',
              header: t('Expires at'),
              cell: (r) => formatTimestamp(r.expires_at),
            },
            {
              id: 'actions',
              header: t('Actions'),
              cell: (r) =>
                r.expires_at * 1000 > Date.now() && (
                  <Button
                    size='sm'
                    variant='outline'
                    onClick={() =>
                      setChange({ id: r.cause, action: 'release' })
                    }
                  >
                    {t('Release')}
                  </Button>
                ),
            },
          ]}
        />
      )}
      {query.isSuccess && events && (
        <StaticDataTable
          data={rows as Row[]}
          getRowKey={(r) => r.id}
          emptyContent={t('No data')}
          columns={[
            {
              id: 'time',
              header: t('Time'),
              cell: (r) => formatTimestamp(r.created),
            },
            { id: 'user', header: t('User ID'), cell: (r) => r.user_id },
            { id: 'key', header: t('Key ID'), cell: (r) => r.token_id },
            { id: 'model', header: t('Model'), cell: (r) => r.model },
            {
              id: 'request',
              header: t('Request ID'),
              cell: (r) => (
                <span title={r.request_id}>{r.request_id.slice(-12)}</span>
              ),
            },
            { id: 'channel', header: t('Channel'), cell: (r) => r.channel_id },
            {
              id: 'result',
              header: t('Result'),
              cell: (r) => <Verdict data={r} />,
            },
            {
              id: 'mode',
              header: t('Mode'),
              cell: (r) => <Value code={r.mode} />,
            },
            {
              id: 'old',
              header: t('Legacy protection'),
              cell: (r) => <Value code={r.old_decision} />,
            },
            {
              id: 'action',
              header: t('Action'),
              cell: (r) => (
                <>
                  {r.mode === 'shadow' && (
                    <span className='text-muted-foreground'>
                      {t('Simulated')} ·{' '}
                    </span>
                  )}
                  <Value code={r.action} />
                  {r.scope && (
                    <>
                      {' '}
                      · <Value code={r.scope} />
                    </>
                  )}
                </>
              ),
            },
            {
              id: 'review',
              header: t('Review'),
              cell: (r) => <Value code={r.review} />,
            },
            {
              id: 'open',
              header: t('Details'),
              cell: (r) => (
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => select(selected === r.id ? 0 : r.id)}
                >
                  {t('Details')}
                </Button>
              ),
            },
          ]}
        />
      )}
      <div className='flex items-center justify-end gap-3'>
        <Button
          variant='outline'
          disabled={filters.page === 1}
          onClick={() => filter({ page: filters.page - 1 })}
        >
          {t('Previous')}
        </Button>
        {number(filters.page)}
        <Button
          variant='outline'
          disabled={(query.data?.length ?? 0) <= 25}
          onClick={() => filter({ page: filters.page + 1 })}
        >
          {t('Next')}
        </Button>
      </div>
      {selected > 0 && (
        <Details
          key={selected}
          id={selected}
          settings={settings}
          onReview={(action) => setChange({ id: selected, action })}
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
    </div>
  )
}
function Details({
  id,
  settings,
  onReview,
}: {
  id: number
  settings: Settings
  onReview: (action: string) => void
}) {
  const { t } = useTranslation()
  const { number } = useLabels()
  const query = useQuery({
    queryKey: ['session-moderation', 'detail', id],
    queryFn: () => read<Row>(`/records/${id}`),
    gcTime: 0,
  })
  const replay = useMutation({
    mutationFn: () => simulate({ settings, event_id: id, semantic: true }),
  })
  if (query.isPending) return <LoadingState />
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />
  const r = query.data
  return (
    <section className='console-surface bg-card space-y-3 rounded-xl border p-5 text-sm'>
      <h3 className='font-semibold break-all'>
        #{id} · {t('Request ID')} {r.request_id}
      </h3>
      <p className='break-all'>
        {r.group_name} · {r.session} ·{' '}
        {r.reliable ? t('Session ID') : t('Sampling only')}
      </p>
      <p>
        {t('Retries')} {number(r.retry)} · {t('Duplicates')}{' '}
        {number(r.duplicates)} · {r.reviewer} {number(r.latency_ms)} ms ·{' '}
        {t('Review tokens')} {number(r.tokens)}
      </p>
      <Verdict data={r} />
      {r.partial && <Value code={r.partial} />}
      {r.excerpt && (
        <pre className='bg-muted max-h-72 overflow-auto rounded-md p-3 whitespace-pre-wrap'>
          {r.excerpt}
        </pre>
      )}
      <div className='flex flex-wrap gap-2'>
        {!r.review && (
          <>
            <Button
              variant='outline'
              onClick={() => onReview('false_positive')}
            >
              {t('False positive')}
            </Button>
            <Button variant='outline' onClick={() => onReview('confirmed')}>
              {t('Confirmed violation')}
            </Button>
          </>
        )}
        {r.excerpt && settings.external && (
          <Button disabled={replay.isPending} onClick={() => replay.mutate()}>
            {t('Replay with review model')}
          </Button>
        )}
      </div>
      {replay.data && (
        <>
          <Verdict data={replay.data.assessment} />
          <Value code={replay.data.action} />
        </>
      )}
    </section>
  )
}
