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

import { StaticDataTable } from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatNumber } from '@/lib/format'

import { getProtocolComparison } from '../api'
import type { BenchmarkGroup, BenchmarkRun, ProtocolStats } from '../types'

const protocolNames = {
  chat: 'Chat Completions',
  responses: 'Responses',
  '': '—',
}

function probeCost(quota: number | null, locale?: string) {
  return quota === null
    ? '—'
    : formatQuotaWithCurrency(quota, {
        digitsLarge: 4,
        digitsSmall: 6,
        abbreviate: false,
        locale,
      })
}

function cacheRate(cached: number | null, input: number, locale?: string) {
  if (cached === null || input <= 0) return '—'
  return `${formatNumber((100 * cached) / input, locale)}%`
}

export function ProbeMetrics({
  run,
  inline,
}: {
  run: BenchmarkRun
  inline?: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const metrics = run.admin_metrics
  if (!metrics) return null
  const cached =
    metrics.cached_tokens !== null &&
    metrics.cached_tokens >= 0 &&
    metrics.cached_tokens <= run.input_tokens &&
    run.input_tokens > 0
      ? metrics.cached_tokens
      : null
  const fields = [
    [t('Channel'), `#${metrics.channel_id}`],
    [t('Protocol'), protocolNames[metrics.protocol]],
    ...(inline && run.kind === 'svg'
      ? [
          [t('Input tokens'), formatNumber(run.input_tokens, locale)],
          [t('Output tokens'), formatNumber(run.output_tokens, locale)],
        ]
      : []),
    [t('Cached tokens'), cached === null ? '—' : formatNumber(cached, locale)],
    [t('Cache hit rate'), cacheRate(cached, run.input_tokens, locale)],
    [
      t('Uncached input tokens'),
      cached === null ? '—' : formatNumber(run.input_tokens - cached, locale),
    ],
    [
      t('Time to first token'),
      metrics.ttft_ms === null
        ? '—'
        : `${formatNumber(metrics.ttft_ms, locale)} ms`,
    ],
    [t('Cost'), probeCost(metrics.quota, locale)],
  ]
  return (
    <dl className='benchmark-run-metrics w-full'>
      {fields.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function ProtocolComparison(props: {
  groups: BenchmarkGroup[]
  selected: string
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [open, setOpen] = useState(false)
  const [group, setGroup] = useState('')
  const [kind, setKind] = useState<BenchmarkRun['kind']>('svg')
  const query = useQuery({
    queryKey: ['benchmark', 'comparison', group, kind],
    queryFn: () => getProtocolComparison(group, kind),
    enabled: open && !!group,
    staleTime: 0,
  })
  return (
    <>
      <Button
        variant='outline'
        size='sm'
        disabled={!props.groups.length}
        onClick={() => {
          const initial =
            props.groups.find((g) => g.group === props.selected) ??
            props.groups.find((g) => g.svg_enabled) ??
            props.groups[0]
          setGroup(initial.group)
          setKind(initial.svg_enabled ? 'svg' : 'candy')
          setOpen(true)
        }}
      >
        {t('Compare protocols')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('Compare protocols')}
        description={t(
          'Scheduled checks from the last 7 days are grouped by channel, model and exact prompt. Cache rates are weighted by reported input tokens. Costs use the Model test log.'
        )}
        contentClassName='sm:max-w-[min(1160px,calc(100%-2rem))]'
      >
        <div className='mb-4 flex flex-wrap gap-4'>
          <div className='min-w-0 space-y-2'>
            <Label htmlFor='comparison-group'>{t('Group')}</Label>
            <NativeSelect
              id='comparison-group'
              value={group}
              onChange={(e) => setGroup(e.target.value)}
            >
              {props.groups.map((g) => (
                <NativeSelectOption key={g.group} value={g.group}>
                  {g.group}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <div className='space-y-2'>
            <Label htmlFor='comparison-kind'>{t('Type')}</Label>
            <NativeSelect
              id='comparison-kind'
              value={kind}
              onChange={(e) =>
                setKind(e.target.value === 'svg' ? 'svg' : 'candy')
              }
            >
              <NativeSelectOption value='svg'>
                {t('SVG drawing')}
              </NativeSelectOption>
              <NativeSelectOption value='candy'>
                {t('Candy logic')}
              </NativeSelectOption>
            </NativeSelect>
          </div>
        </div>
        {query.isPending && <LoadingState className='min-h-32' />}
        {query.isError && <ErrorState onRetry={() => void query.refetch()} />}
        {query.isSuccess && (
          <StaticDataTable<ProtocolStats>
            data={query.data}
            tableClassName='tabular-nums'
            emptyContent={t('No matching benchmark results')}
            columns={[
              {
                id: 'channel',
                header: (
                  <>
                    {t('Channel')} / {t('Model')}
                  </>
                ),
                cell: (row) => (
                  <>
                    <strong>#{row.channel_id}</strong>
                    <div className='text-muted-foreground text-xs'>
                      {row.model}
                    </div>
                  </>
                ),
              },
              {
                id: 'prompt',
                header: t('Prompt name'),
                cell: (row) => (
                  <div className='max-w-44 wrap-anywhere whitespace-normal'>
                    {row.prompt_name ||
                      (kind === 'svg'
                        ? t('SVG drawing')
                        : t('Candy logic'))}{' '}
                    <span className='text-muted-foreground text-xs'>
                      #{row.prompt_id}
                    </span>
                  </div>
                ),
              },
              {
                id: 'protocol',
                header: t('Protocol'),
                cell: (row) => protocolNames[row.protocol],
              },
              {
                id: 'passed',
                header: (
                  <>
                    {t('Passed')} / {t('Requests')}
                  </>
                ),
                cell: (row) =>
                  `${formatNumber(row.passed, locale)} / ${formatNumber(row.attempts, locale)}`,
              },
              {
                id: 'samples',
                header: t('Cache samples'),
                cell: (row) => formatNumber(row.cache_samples, locale),
              },
              {
                id: 'rate',
                header: t('Cache hit rate'),
                cell: (row) =>
                  cacheRate(row.cached_tokens, row.input_tokens, locale),
              },
              {
                id: 'uncached',
                header: t('Average uncached input'),
                cell: (row) =>
                  row.cache_samples
                    ? formatNumber(
                        (row.input_tokens - row.cached_tokens) /
                          row.cache_samples,
                        locale
                      )
                    : '—',
              },
              {
                id: 'cost',
                header: t('Cost per request'),
                cell: (row) =>
                  probeCost(row.billed ? row.quota / row.billed : null, locale),
              },
              {
                id: 'ttft',
                header: t('Average TTFT'),
                cell: (row) =>
                  row.timed
                    ? `${formatNumber(row.ttft_ms / row.timed, locale)} ms`
                    : '—',
              },
            ]}
          />
        )}
      </Dialog>
    </>
  )
}
