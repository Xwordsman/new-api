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
import { useMutation, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { formatTimestamp } from '@/lib/format'

import { read, simulate, type Row, type Settings } from './api'
import { RecordUsername, Value, Verdict } from './labels'
import { useLabels } from './use-labels'

export function RecordDetails({
  onUser,
  id,
  settings,
  accessKey,
  onReview,
}: {
  onUser: (id: number) => void
  id: number
  settings?: Settings
  accessKey: string
  onReview: (action: string) => void
}) {
  const { t } = useTranslation()
  const { number, labels } = useLabels()
  const query = useQuery({
    queryKey: ['session-moderation', accessKey, 'detail', id],
    queryFn: () => read<Row>(`/records/${id}`),
    gcTime: 0,
  })
  const replay = useMutation({
    mutationFn: (policy: Settings) =>
      simulate({ settings: policy, event_id: id, semantic: true }),
  })
  if (query.isPending) return <LoadingState />
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />
  const r = query.data
  return (
    <div className='space-y-4 text-sm'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <RecordUsername user={r} onView={onUser} />
        <span className='text-muted-foreground tabular-nums'>
          {formatTimestamp(r.created)}
        </span>
      </div>
      <dl className='grid grid-cols-2 gap-3'>
        <div className='col-span-2'>
          <dt className='text-muted-foreground'>{t('Request ID')}</dt>
          <dd className='flex items-center gap-1 break-all'>
            {r.request_id || '—'}
            {r.request_id && (
              <CopyButton
                className='size-6'
                value={r.request_id}
                aria-label={t('Request ID')}
              />
            )}
          </dd>
        </div>
        <div className='col-span-2'>
          <dt className='text-muted-foreground'>
            {r.reliable ? t('Session ID') : t('Sampling only')}
          </dt>
          <dd className='flex items-center gap-1 break-all'>
            {r.session || '—'}
            {r.session && (
              <CopyButton
                className='size-6'
                value={r.session}
                aria-label={t('Session ID')}
              />
            )}
          </dd>
        </div>
        {[
          [t('Model'), r.model],
          [t('Group'), r.group_name],
          [t('Key ID'), r.token_id],
          [t('Channel'), r.channel_id],
          [t('Retries'), number(r.retry)],
          [t('Duplicates'), number(r.duplicates)],
          [t('Review model'), `${r.reviewer} ${number(r.latency_ms)} ms`],
          [t('Review tokens'), number(r.tokens)],
          [t('Mode'), labels[r.mode] || r.mode],
          [t('Action'), labels[r.action] || r.action],
          [t('Scope'), labels[r.scope] || r.scope],
          [t('Review status'), labels[r.review] || r.review],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className='text-muted-foreground'>{label}</dt>
            <dd className='break-all'>{value || '—'}</dd>
          </div>
        ))}
      </dl>
      <Verdict data={r} />
      {r.partial && <Value code={r.partial} />}
      {r.excerpt && (
        <pre className='bg-muted max-h-72 overflow-auto rounded-md p-3 whitespace-pre-wrap'>
          {r.excerpt}
        </pre>
      )}
      <div className='flex flex-wrap gap-2'>
        {settings && !r.review && (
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
        {r.excerpt && settings?.external && (
          <Button
            disabled={replay.isPending}
            onClick={() => replay.mutate(settings)}
          >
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
    </div>
  )
}
