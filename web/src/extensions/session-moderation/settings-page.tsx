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
import { useTranslation } from 'react-i18next'

import { StaticDataTable } from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { formatTimestamp } from '@/lib/format'

import { read, type Overview, type Settings } from './api'
import { Value } from './labels'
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
    <SectionPageLayout>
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
          <Tabs defaultValue='overview' className='gap-6 pb-6'>
            <div className='flex flex-wrap items-center justify-between gap-3'>
              <TabsList className='h-auto max-w-full flex-wrap justify-start'>
                <TabsTrigger value='overview'>{t('Overview')}</TabsTrigger>
                <TabsTrigger value='records'>
                  {t('Protection logs')}
                </TabsTrigger>
                <TabsTrigger value='upstream'>
                  {t('Upstream refusal')}
                </TabsTrigger>
                <TabsTrigger value='sessions'>{t('Sessions')}</TabsTrigger>
                <TabsTrigger value='users'>{t('Risk users')}</TabsTrigger>
                <TabsTrigger value='settings'>{t('Settings')}</TabsTrigger>
              </TabsList>
              <span className='text-sm font-medium'>
                <Value code={data.mode} />
              </span>
            </div>
            <TabsContent value='overview'>
              <Dashboard />
            </TabsContent>
            {(['records', 'upstream', 'sessions', 'users'] as const).map(
              (view) => (
                <TabsContent key={view} value={view}>
                  <Records view={view} settings={data} />
                </TabsContent>
              )
            )}
            <TabsContent value='settings' keepMounted>
              <SettingsForm settings={data} />
            </TabsContent>
          </Tabs>
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
function Dashboard() {
  const { t } = useTranslation()
  const { number } = useLabels()
  const query = useQuery({
    queryKey: ['session-moderation', 'overview'],
    queryFn: () => read<Overview>('/overview'),
  })
  if (query.isPending) return <LoadingState />
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />
  const { days, queue, timings } = query.data
  return (
    <div className='space-y-5'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h3 className='font-semibold'>{t('Review queue')}</h3>
        <Button
          variant='outline'
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {t('Refresh')}
        </Button>
      </div>
      <dl className='grid gap-3 sm:grid-cols-3'>
        {[
          { label: t('Pending'), value: queue.pending },
          { label: t('Running'), value: queue.running },
          { label: t('Dropped'), value: queue.dropped },
        ].map(({ label, value }) => (
          <div
            key={label}
            className='console-surface bg-card space-y-2 rounded-xl border p-4'
          >
            <dt className='text-muted-foreground text-sm'>{label}</dt>
            <dd className='text-xl font-semibold tabular-nums'>
              {number(value)}
            </dd>
          </div>
        ))}
      </dl>
      {queue.last_error && (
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
          {
            id: 'reviews',
            header: t('Reviews'),
            cell: (d) => number(d.reviews),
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
            id: 'old',
            header: t('Legacy block, new allow'),
            cell: (d) => number(d.old_only),
          },
          {
            id: 'new',
            header: t('Legacy allow, new risk'),
            cell: (d) => number(d.new_only),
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
    </div>
  )
}
