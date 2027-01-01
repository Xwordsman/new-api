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
import { ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StaticDataTable } from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { StatCardValue } from '@/components/stat-card-value'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { formatTimestamp } from '@/lib/format'

import { read, type Day, type Overview, type Settings } from './api'
import { Value } from './labels'
import type { RecordFilters } from './record-filters'
import { Records } from './records'
import { SettingsForm } from './settings-form'
import { useLabels } from './use-labels'

export function SessionModerationSettingsPage() {
  const { t } = useTranslation()
  const settings = useQuery({
    queryKey: ['session-moderation', 'settings'],
    queryFn: () => read<Settings>('/settings'),
  })
  const data = settings.data
  return (
    <SectionPageLayout fixedContent>
      <SectionPageLayout.Title
        icon={ShieldCheck}
        eyebrow='SESSION MODERATION'
        description={t(
          'Review evidence and manage temporary API restrictions.'
        )}
      >
        {t('Session moderation')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Content>
        {settings.isPending && <LoadingState />}
        {settings.isError && (
          <ErrorState onRetry={() => void settings.refetch()} />
        )}
        {data && (
          <ModerationPanel settings={data} canRelease accessKey='root' />
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

type OpenRecords = (
  view: 'upstream' | 'records',
  filters: RecordFilters
) => void

export function ModerationPanel({
  settings: data,
  canRelease,
  accessKey,
}: {
  settings?: Settings
  canRelease: boolean
  accessKey: string
}) {
  const { t } = useTranslation()
  const [tab, setTab] = useState('overview')
  const [filters, setFilters] = useState<RecordFilters>()
  const openRecords: OpenRecords = (view, selection) => {
    setTab(view)
    setFilters(selection)
  }
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => {
        setTab(String(value))
        setFilters(undefined)
      }}
      className='h-full min-h-0 gap-3'
    >
      <div className='flex shrink-0 items-center justify-between gap-3'>
        <TabsList className='max-w-full min-w-0 justify-start overflow-x-auto'>
          <TabsTrigger value='overview'>{t('Overview')}</TabsTrigger>
          <TabsTrigger value='records'>{t('Moderation records')}</TabsTrigger>
          <TabsTrigger value='upstream'>{t('Upstream refusal')}</TabsTrigger>
          <TabsTrigger value='sessions'>{t('Sessions')}</TabsTrigger>
          <TabsTrigger value='users'>{t('Risk users')}</TabsTrigger>
          {data && <TabsTrigger value='settings'>{t('Settings')}</TabsTrigger>}
        </TabsList>
        {data && (
          <span className='hidden shrink-0 text-sm font-medium sm:block'>
            <Value code={data.mode} />
          </span>
        )}
      </div>
      <TabsContent value='overview' className='min-h-0 overflow-auto'>
        <Dashboard accessKey={accessKey} settings={data} onOpen={openRecords} />
      </TabsContent>
      {(['records', 'upstream', 'sessions', 'users'] as const).map((view) => (
        <TabsContent key={view} value={view} className='min-h-0 min-w-0'>
          <Records
            key={accessKey}
            view={view}
            initialFilters={tab === view ? filters : undefined}
            onTimeline={(id) => openRecords('records', { user: String(id) })}
            settings={data}
            accessKey={accessKey}
            canRelease={canRelease}
          />
        </TabsContent>
      ))}
      {data && (
        <TabsContent
          value='settings'
          className='min-h-0 overflow-auto'
          keepMounted
        >
          <SettingsForm settings={data} />
        </TabsContent>
      )}
    </Tabs>
  )
}
function Dashboard({
  onOpen,
  accessKey,
  settings,
}: {
  onOpen: OpenRecords
  accessKey: string
  settings?: Settings
}) {
  const [range, setRange] = useState(7)
  const { t } = useTranslation()
  const { number } = useLabels()
  const query = useQuery({
    queryKey: ['session-moderation', accessKey, 'overview', range],
    queryFn: () => read<Overview>('/overview', { days: range }),
  })
  if (query.isPending) return <LoadingState />
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />
  const {
    days,
    gateway,
    sampling,
    queue,
    timings = [],
    distribution = [],
    failures = [],
  } = query.data
  const total = (key: keyof (typeof days)[number]) =>
    days.reduce((sum, day) => sum + (day[key] ?? 0), 0)
  const requests = gateway?.reduce((sum, d) => sum + d.requests, 0)
  const covered = gateway?.reduce((sum, d) => sum + d.covered, 0)
  const processed = sampling?.reduce((sum, d) => sum + d.requests, 0)
  const inputs = sampling?.reduce((sum, d) => sum + d.inputs, 0)
  const coverage = (matched?: number, count?: number) =>
    count && matched !== undefined ? `${number((100 * matched) / count)}%` : '—'
  const gatewayByDay = new Map(gateway?.map((d) => [d.day, d]))
  const samplingByDay = new Map(sampling?.map((d) => [d.day, d]))
  const traffic = settings
    ? [
        { label: t('Gateway requests'), value: requests },
        { label: t('Matched reviews'), value: covered },
        { label: t('AI review coverage'), value: coverage(covered, requests) },
        { label: t('Available excerpts'), value: total('excerpts') },
        { label: t('Processed by moderation'), value: processed || undefined },
        {
          label: t('Requests with new user text'),
          value: processed ? inputs : undefined,
        },
        {
          label: t('Requests without new user text'),
          value:
            processed && inputs !== undefined ? processed - inputs : undefined,
        },
        { label: t('Sent to AI'), value: total('submitted') },
      ]
    : []
  const period = {
    from: days.at(-1)?.day,
    until: days.length ? days[0].day + 86400 : undefined,
  }
  const metrics: {
    label: string
    value?: number | string
    open?: () => void
  }[] = [
    ...traffic,
    { label: t('Recorded review attempts'), value: total('attempts') },
    { label: t('Checked'), value: total('reviews') },
    { label: t('Partial reviews'), value: total('partial') },
    { label: t('Errors'), value: total('errors') },
    { label: t('Allowed'), value: total('allowed') },
    { label: t('Intent is uncertain'), value: total('uncertain') },
    { label: t('Flagged by AI'), value: total('violations') },
    { label: t('Blocked requests'), value: total('blocked') },

    {
      label: t('Upstream refusal'),
      value: total('refusals'),
      open: () => onOpen('upstream', period),
    },
    {
      label: t('Refusals with an AI verdict'),
      value: total('reviewed_refusals'),
      open: () => onOpen('upstream', { ...period, ai_review: 'reviewed' }),
    },
    {
      label: t('Refusals without an AI verdict'),
      value: total('refusals') - total('reviewed_refusals'),
      open: () => onOpen('upstream', { ...period, ai_review: 'missing' }),
    },
    {
      label: t('Blocked retries'),
      value: total('blocked_retries'),
      open: () =>
        onOpen('records', { ...period, scope: 'replay', action: 'denied' }),
    },
  ]
  const noAllowedExcerpts =
    settings && (!settings.store_excerpts || !settings.allow_sample_percent)
  return (
    <div className='space-y-5'>
      {settings &&
        (settings.mode !== 'enforce' ||
          !settings.external ||
          noAllowedExcerpts) && (
          <Alert>
            <AlertDescription>
              {settings.mode !== 'enforce' && <Value code={settings.mode} />}
              {!settings.external && <p>{t('AI review is off.')}</p>}
              {noAllowedExcerpts && (
                <p>{t('Excerpt sampling for allowed requests is off.')}</p>
              )}
            </AlertDescription>
          </Alert>
        )}
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <label className='flex items-center gap-2 text-sm'>
          {t('Days')}
          <NativeSelect
            value={String(range)}
            onChange={(event) => setRange(Number(event.target.value))}
          >
            {Array.from({ length: 30 }, (_, i) => (
              <NativeSelectOption key={i} value={String(i + 1)}>
                {number(i + 1)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        <Button
          variant='outline'
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {t('Refresh')}
        </Button>
      </div>
      <p className='text-muted-foreground text-sm'>
        {t(
          'Checked counts valid AI verdicts in the selected UTC days. Blocked requests count actual gateway denials.'
        )}
        {settings && (
          <>
            {' '}
            {t(
              'Coverage is the share of unique request IDs in usage and error logs with a valid AI verdict in this period.'
            )}
            {sampling?.[0] && (
              <span className='block'>
                {t(
                  'Moderation traffic and new user text counts start at {{time}}.',
                  {
                    time: `${new Date(sampling[0].since * 1000)
                      .toISOString()
                      .slice(0, 19)
                      .replace('T', ' ')} UTC`,
                  }
                )}
              </span>
            )}
            {!gateway && (
              <span className='block'>
                {t('Gateway logs are unavailable.')}
              </span>
            )}
          </>
        )}
      </p>
      <dl className='grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4'>
        {metrics.map(({ label, value, open }) => (
          <div
            key={label}
            className='console-surface bg-card space-y-2 rounded-xl border p-4'
          >
            <dt className='text-muted-foreground text-sm'>
              {open ? (
                <Button
                  variant='link'
                  className='h-auto p-0 text-start whitespace-normal'
                  onClick={open}
                >
                  {label}
                </Button>
              ) : (
                label
              )}
            </dt>
            <dd>
              <StatCardValue
                value={
                  typeof value === 'number' ? number(value) : (value ?? '—')
                }
                className='text-2xl sm:text-2xl'
              />
            </dd>
          </div>
        ))}
      </dl>
      {queue && (
        <>
          <h3 className='font-semibold'>
            {t('Review queue on this node since restart')}
          </h3>
          <dl className='flex flex-wrap gap-x-6 gap-y-2 text-sm'>
            {[
              { label: t('Pending'), value: queue.pending },
              { label: t('Running'), value: queue.running },
              { label: t('Dropped'), value: queue.dropped },
              { label: t('Skipped'), value: queue.skipped ?? 0 },
              { label: t('Consecutive failures'), value: queue.failures ?? 0 },
            ].map(({ label, value }) => (
              <div key={label} className='flex items-center gap-2'>
                <dt className='text-muted-foreground text-sm'>{label}</dt>
                <dd className='font-semibold tabular-nums'>{number(value)}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {queue?.last_error && (
        <p className='text-sm'>
          {t('Last error')} · <Value code={queue.last_error} /> ·{' '}
          {formatTimestamp(queue.paused_until)}
        </p>
      )}
      {timings.length > 0 && (
        <section className='space-y-3'>
          <h3 className='font-semibold'>
            {t('TTFT on this node (last 256 successful streams per mode)')}
          </h3>
          <StaticDataTable
            data={timings}
            getRowKey={(r) => r.mode}
            columns={[
              {
                id: 'mode',
                header: t('Mode'),
                cell: (r) => <Value code={r.mode} />,
              },
              {
                id: 'samples',
                header: t('Samples'),
                cell: (r) => number(r.samples),
              },
              {
                id: 'median',
                header: 'P50 (ms)',
                cell: (r) => number(r.median_ms),
              },
              { id: 'p95', header: 'P95 (ms)', cell: (r) => number(r.p95_ms) },
            ]}
          />
        </section>
      )}
      <StaticDataTable
        data={days}
        getRowKey={(d) => d.day}
        columns={[
          {
            id: 'date',
            header: `${t('Date')} (UTC)`,
            cell: (d) => new Date(d.day * 1000).toISOString().slice(0, 10),
          },
          ...(settings
            ? [
                {
                  id: 'gateway',
                  header: t('Gateway requests'),
                  cell: (d: Day) =>
                    gateway
                      ? number(gatewayByDay.get(d.day)?.requests ?? 0)
                      : '—',
                },
                {
                  id: 'covered',
                  header: t('Matched reviews'),
                  cell: (d: Day) =>
                    gateway
                      ? number(gatewayByDay.get(d.day)?.covered ?? 0)
                      : '—',
                },
                {
                  id: 'coverage',
                  header: t('AI review coverage'),
                  cell: (d: Day) => {
                    const row = gatewayByDay.get(d.day)
                    return coverage(row?.covered, row?.requests)
                  },
                },
                {
                  id: 'processed',
                  header: t('Processed by moderation'),
                  cell: (d: Day) => {
                    const row = samplingByDay.get(d.day)
                    return row ? number(row.requests) : '—'
                  },
                },
                {
                  id: 'inputs',
                  header: t('Requests with new user text'),
                  cell: (d: Day) => {
                    const row = samplingByDay.get(d.day)
                    return row ? number(row.inputs) : '—'
                  },
                },
                {
                  id: 'submitted',
                  header: t('Sent to AI'),
                  cell: (d: Day) => number(d.submitted),
                },
                {
                  id: 'excerpts',
                  header: t('Available excerpts'),
                  cell: (d: Day) => number(d.excerpts),
                },
              ]
            : []),
          {
            id: 'reviews',
            header: t('Reviews'),
            cell: (d) => number(d.reviews),
          },
          {
            id: 'attempts',
            header: t('Recorded review attempts'),
            cell: (d) => number(d.attempts ?? 0),
          },
          {
            id: 'valid',
            header: t('Valid verdict rate'),
            cell: (d) =>
              d.attempts ? `${number((100 * d.reviews) / d.attempts)}%` : '—',
          },
          {
            id: 'complete',
            header: t('Complete review rate'),
            cell: (d) =>
              d.attempts ? `${number((100 * d.complete) / d.attempts)}%` : '—',
          },
          {
            id: 'errors',
            header: t('Errors'),
            cell: (d) => number(d.errors ?? 0),
          },
          {
            id: 'partial',
            header: t('Partial reviews'),
            cell: (d) => number(d.partial ?? 0),
          },
          {
            id: 'violations',
            header: t('AI flag rate'),
            cell: (d) =>
              d.reviews
                ? `${number((100 * (d.violations ?? 0)) / d.reviews)}%`
                : '—',
          },
          {
            id: 'flagged',
            header: t('Flagged session rate'),
            cell: (d) =>
              d.checked_sessions
                ? `${number((100 * d.flagged_sessions) / d.checked_sessions)}%`
                : '—',
          },
          {
            id: 'risk',
            header: t('Risk sessions'),
            cell: (d) => number(d.risks),
          },
          {
            id: 'refused',
            header: t('Upstream refusal'),
            cell: (d) => number(d.refusals),
          },
          {
            id: 'fp',
            header: t('False positive rate'),
            cell: (d) =>
              d.reviewed
                ? `${number((100 * d.false_positives) / d.reviewed)}%`
                : '—',
          },
          {
            id: 'tokens',
            header: t('Review tokens'),
            cell: (d) => number(d.tokens),
          },
        ]}
      />
      {failures.length > 0 && (
        <StaticDataTable
          data={failures}
          getRowKey={(r) => [r.verdict, r.partial].join('-')}
          columns={[
            {
              id: 'verdict',
              header: t('Review failures'),
              cell: (r) => <Value code={r.verdict} />,
            },
            {
              id: 'partial',
              header: t('Partial reviews'),
              cell: (r) => <Value code={r.partial} />,
            },
            { id: 'hits', header: t('Requests'), cell: (r) => number(r.hits) },
          ]}
        />
      )}
      {distribution.length > 0 && (
        <StaticDataTable
          data={distribution}
          getRowKey={(r) => `${r.category}-${r.action}`}
          columns={[
            {
              id: 'category',
              header: t('Category'),
              cell: (r) => <Value code={r.category} />,
            },
            {
              id: 'action',
              header: t('Action'),
              cell: (r) => <Value code={r.action} />,
            },
            { id: 'hits', header: t('Requests'), cell: (r) => number(r.hits) },
          ]}
        />
      )}
    </div>
  )
}
