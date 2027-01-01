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
import type { ColumnDef } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { TruncatedCell } from '@/components/data-table'
import { GroupBadge } from '@/components/group-badge'
import { StatusBadge, type StatusVariant } from '@/components/status-badge'
import { TableId } from '@/components/table-id'
import { Button } from '@/components/ui/button'
import { ModelBadge } from '@/features/usage-logs/components/model-badge'
import { formatTimestamp } from '@/lib/format'

import type { RecordUser, RiskUser, Row, Session } from './api'
import { RecordUsername, Value } from './labels'
import { useLabels } from './use-labels'

const verdictColors: Record<string, StatusVariant> = {
  denied: 'danger',
  unsafe: 'danger',
  allow: 'success',
  uncertain: 'warning',
}

export function useRecordColumns(props: {
  canRelease: boolean
  grouped: boolean
  onUser: (id: number) => void
  onDetails: (id: number) => void
  onTimeline: (id: number) => void
  onRelease: (id: number) => void
}) {
  const { t } = useTranslation()
  const { number, labels } = useLabels()
  const excerptLabels = {
    missing: t('No excerpt saved'),
    restricted: t('You do not have permission to view excerpts.'),
    expired: t('Expired'),
    available: t('Preview unavailable'),
  }
  const username = {
    accessorKey: 'username',
    header: t('Username'),
    size: 166,
    meta: { label: t('Username'), mobileTitle: true },
    cell: ({ row }: { row: { original: RecordUser } }) => (
      <RecordUsername user={row.original} onView={props.onUser} />
    ),
  }
  const key = {
    accessorKey: 'token_id',
    header: t('Key ID'),
    size: 76,
    cell: ({ getValue }: { getValue: () => unknown }) => (
      <TableId value={String(getValue() || '—')} />
    ),
  }
  const users: ColumnDef<RiskUser>[] = [
    username,
    {
      accessorKey: 'top_category',
      header: t('Most frequent category'),
      size: 210,
      cell: ({ row }) => <Value code={row.original.top_category} />,
    },
    {
      accessorKey: 'incidents',
      header: t('Requests'),
      cell: ({ row }) => number(row.original.incidents),
    },
    {
      accessorKey: 'flagged',
      header: t('Flagged by AI'),
      cell: ({ row }) => number(row.original.flagged ?? 0),
    },
    {
      accessorKey: 'refusals',
      header: t('Upstream refusal'),
      cell: ({ row }) => number(row.original.refusals ?? 0),
    },
    {
      accessorKey: 'sessions',
      header: t('Sessions'),
      cell: ({ row }) => number(row.original.sessions),
    },
    {
      accessorKey: 'keys',
      header: t('API Keys'),
      cell: ({ row }) => number(row.original.keys),
    },
    {
      id: 'timeline',
      header: t('Action'),
      enableHiding: false,
      size: 150,
      cell: ({ row }) => (
        <Button
          variant='link'
          size='sm'
          onClick={() => props.onTimeline(row.original.user_id)}
        >
          {t('Moderation records')}
        </Button>
      ),
    },
  ]
  const sessions: ColumnDef<Session>[] = [
    username,
    key,
    {
      accessorKey: 'scope',
      header: t('Scope'),
      size: 96,
      meta: { mobileBadge: true },
      cell: ({ row }) => (
        <StatusBadge
          label={labels[row.original.scope]}
          variant='info'
          copyable={false}
        />
      ),
    },
    {
      accessorKey: 'id',
      header: t('Session'),
      size: 200,
      cell: ({ row: { original } }) =>
        ['session', 'input'].includes(original.scope) ? (
          <div className='flex flex-wrap items-center gap-1'>
            <span title={original.id} className='font-mono'>
              {original.id.slice(0, 12)}
            </span>
            <CopyButton
              value={original.id}
              className='size-6'
              aria-label={t('Session ID')}
            />
            {!original.reliable && original.scope === 'session' && (
              <span className='text-muted-foreground'>
                {t('Sampling only')}
              </span>
            )}
          </div>
        ) : (
          '—'
        ),
    },
    {
      accessorKey: 'requests',
      header: t('Requests'),
      size: 92,
      cell: ({ row }) =>
        ['input', 'user', 'replay'].includes(row.original.scope)
          ? '—'
          : number(row.original.requests),
    },
    {
      accessorKey: 'next_check',
      header: t('Next review'),
      size: 104,
      cell: ({ row }) =>
        ['input', 'user', 'replay'].includes(row.original.scope)
          ? '—'
          : number(row.original.next_check),
    },
    {
      accessorKey: 'last_seen',
      header: t('Last seen'),
      size: 168,
      cell: ({ row }) => formatTimestamp(row.original.last_seen),
    },
    {
      accessorKey: 'expires_at',
      header: t('Expires at'),
      size: 168,
      cell: ({ row }) => formatTimestamp(row.original.expires_at),
    },
  ]
  if (props.canRelease) {
    sessions.push({
      id: 'actions',
      header: t('Actions'),
      size: 88,
      enableHiding: false,
      cell: ({ row: { original } }) =>
        original.expires_at * 1000 > Date.now() && (
          <Button
            size='sm'
            variant='outline'
            onClick={() => props.onRelease(original.cause)}
          >
            {t('Release')}
          </Button>
        ),
    })
  }
  const events: ColumnDef<Row>[] = [
    {
      accessorKey: 'created',
      header: t('Time'),
      size: 144,
      cell: ({ row: { original } }) => (
        <div className='tabular-nums'>
          {!!original.first_seen &&
            original.first_seen !== original.created && (
              <div className='text-muted-foreground'>
                {formatTimestamp(original.first_seen)} –
              </div>
            )}
          {formatTimestamp(original.created)}
        </div>
      ),
    },
    username,
    {
      accessorKey: 'model',
      header: t('Model'),
      size: 156,
      cell: ({ row }) =>
        row.original.model ? (
          <ModelBadge modelName={row.original.model} wrapText />
        ) : (
          '—'
        ),
    },
    {
      accessorKey: 'verdict',
      header: t('Result'),
      size: 142,
      meta: { mobileBadge: true },
      cell: ({ row: { original } }) => {
        const upstream = original.source === 'upstream'
        return (
          <div className='max-w-36 whitespace-normal'>
            <StatusBadge
              label={
                upstream
                  ? t('Upstream refusal')
                  : labels[original.verdict] || original.verdict || '—'
              }
              variant={upstream ? 'warning' : verdictColors[original.verdict]}
              copyable={false}
            />
            {original.partial && (
              <span className='text-muted-foreground block text-xs'>
                <Value code={original.partial} />
              </span>
            )}
          </div>
        )
      },
    },
    {
      accessorKey: 'preview',
      header: t('Request content'),
      size: 266,
      cell: ({ row: { original } }) => {
        const status = original.excerpt_status ?? 'available'
        const preview = status === 'available' && original.preview
        return (
          <TruncatedCell
            className='max-w-64'
            contentClassName={preview ? undefined : 'text-muted-foreground'}
          >
            {preview || excerptLabels[status]}
          </TruncatedCell>
        )
      },
    },
    {
      accessorKey: 'reason',
      header: t('Review reason'),
      size: 266,
      cell: ({ row: { original } }) => (
        <TruncatedCell className='max-w-64'>
          {original.reason ||
            (original.source === 'upstream' ? original.verdict : '—')}
        </TruncatedCell>
      ),
    },
    {
      accessorKey: 'category',
      header: t('Category'),
      size: 118,
      cell: ({ row: { original } }) => (
        <div className='whitespace-normal'>
          <Value code={original.category} />
          {original.severity && (
            <span className='text-muted-foreground block'>
              <Value code={original.severity} />
            </span>
          )}
        </div>
      ),
    },
    {
      accessorKey: 'action',
      header: t('Action'),
      size: 126,
      cell: ({ row: { original } }) => (
        <div className='whitespace-normal'>
          {original.mode === 'shadow' && (
            <span className='text-muted-foreground block'>
              {t('Simulated')}
            </span>
          )}
          <Value code={original.action} />
          {original.scope && (
            <>
              {' '}
              · <Value code={original.scope} />
            </>
          )}
        </div>
      ),
    },
    {
      accessorKey: 'review',
      header: t('Review status'),
      size: 84,
      cell: ({ row }) => <Value code={row.original.review} />,
    },
    props.grouped
      ? {
          accessorKey: 'hits',
          header: `${t('Requests')} / ${t('Sessions')}`,
          size: 176,
          cell: ({ row: { original } }) => (
            <div className='whitespace-normal tabular-nums'>
              {number(original.hits ?? 1)} / {number(original.sessions ?? 1)}
              {original.reliable_sessions !== undefined &&
                original.reliable_sessions < (original.sessions ?? 1) && (
                  <div className='text-muted-foreground text-xs'>
                    {t('Reliable session IDs')} ·{' '}
                    {number(original.reliable_sessions)}
                  </div>
                )}
              {!!original.duplicate_hits && (
                <div className='text-muted-foreground text-xs'>
                  {t('Duplicates')} · {number(original.duplicate_hits)}
                </div>
              )}
            </div>
          ),
        }
      : {
          accessorKey: 'request_id',
          header: t('Request ID'),
          size: 138,
          cell: ({ row: { original } }) =>
            original.request_id ? (
              <div className='flex items-center gap-1'>
                <span title={original.request_id} className='font-mono'>
                  {original.request_id.slice(-12)}
                </span>
                <CopyButton
                  className='size-6'
                  value={original.request_id}
                  aria-label={t('Request ID')}
                />
              </div>
            ) : (
              '—'
            ),
        },
    {
      accessorKey: 'group_name',
      header: t('Group'),
      size: 128,
      cell: ({ row }) =>
        row.original.group_name ? (
          <GroupBadge group={row.original.group_name} type='text' />
        ) : (
          '—'
        ),
    },
    key,
    {
      accessorKey: 'channel_id',
      header: t('Channel'),
      size: 80,
      cell: ({ row }) => <TableId value={row.original.channel_id || '—'} />,
    },
    {
      accessorKey: 'mode',
      header: t('Mode'),
      size: 108,
      cell: ({ row }) => <Value code={row.original.mode} />,
    },
    {
      accessorKey: 'source',
      header: t('Source'),
      size: 120,
      cell: ({ row }) => <Value code={row.original.source} />,
    },
    {
      accessorKey: 'confidence',
      header: t('Confidence'),
      size: 106,
      cell: ({ row }) =>
        row.original.confidence > 0
          ? `${number(row.original.confidence * 100)}%`
          : '—',
    },
    {
      id: 'actions',
      header: t('Details'),
      size: 72,
      enableHiding: false,
      cell: ({ row }) => (
        <Button
          size='sm'
          variant='outline'
          onClick={() => props.onDetails(row.original.id)}
        >
          {t('Details')}
        </Button>
      ),
    },
  ]
  return { users, sessions, events }
}
