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

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { StatusBadge } from '@/components/status-badge'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatTimestamp } from '@/lib/format'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { getBenchmarkRun } from '../api'
import {
  runDisplayStatus,
  svgQualityLabel,
  useRunStatuses,
} from '../hooks/use-run-statuses'
import type { BenchmarkRun, RunSelection } from '../types'
import { ArtworkDetail } from './artwork-detail'
import { ArtworkResult, ArtworkZoom } from './artwork-preview'
import { ProbeMetrics } from './protocol-comparison'
import { RegenerateResult } from './regenerate-result'
import { ResultActions } from './result-actions'

function useBenchmarkRun(id: number, version: number | null) {
  const runId = version ?? id
  const role = useAuthStore((state) => state.auth.user?.role ?? ROLE.GUEST)
  return useQuery({
    queryKey: [
      'benchmark',
      'run',
      runId,
      version === null ? 'latest' : 'exact',
      role,
    ],
    queryFn: () => getBenchmarkRun(runId, version === null),
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 5000 : false),
  })
}

export function RunResult(props: {
  id: number
  paused: boolean
  onOpen: (id: number) => void
  onDeleted: () => void
}) {
  const [version, setVersion] = useState<number | null>(null)
  const query = useBenchmarkRun(props.id, version)
  if (query.isPending) return <LoadingState className='min-h-32' />
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />
  return (
    <ResultContent
      {...props}
      inline
      run={query.data}
      version={version}
      onVersion={setVersion}
    />
  )
}

function ResultContent(props: {
  id: number
  run: BenchmarkRun
  version: number | null
  onVersion: (id: number | null) => void
  inline?: boolean
  paused?: boolean
  onOpen?: (id: number) => void
  onDeleted: () => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const statuses = useRunStatuses()
  const role = useAuthStore((state) => state.auth.user?.role ?? ROLE.GUEST)
  const { run, version, onVersion: setVersion } = props
  const automaticReason: Record<string, string> = {
    no_graphics: t('No visible SVG shapes were found.'),
    missing_motion: t(
      'The prompt asks for motion, but no animation was detected.'
    ),
    sparse_graphics: t('The animation contains very few shapes.'),
    invalid_svg: t('Invalid SVG'),
    source_ok: t('No obvious issues found in the SVG source.'),
  }
  let statusLabel = statuses[run.status].label
  if (run.kind === 'svg' && run.status === 'passed') {
    statusLabel = t('SVG structure passed')
  } else if (run.kind === 'svg' && run.status === 'request_failed') {
    statusLabel = t('Generation error')
  } else if (
    run.status === 'invalid' &&
    run.error_code === 'output_too_large'
  ) {
    statusLabel = t('Response too large')
  }
  const candyFailed =
    run.kind === 'candy' &&
    run.status !== 'passed' &&
    run.status !== 'wrong_answer' &&
    run.status !== 'running'
  const artwork = !props.inline && run.kind === 'svg'
  const title = run.kind === 'candy' ? t('Candy logic') : t('SVG drawing')
  return (
    <article
      className={cn(
        'benchmark-result min-w-0 space-y-3',
        artwork && 'benchmark-artwork-summary',
        props.inline && 'benchmark-result-inline'
      )}
    >
      <div className='benchmark-result-heading flex flex-wrap items-center justify-between gap-2'>
        <h3 className='flex min-w-0 items-center gap-2 text-xs font-semibold wrap-anywhere'>
          {props.inline && (
            <span className='text-primary font-mono text-[10px]' aria-hidden>
              {run.kind === 'candy' ? 'A' : 'B'}
            </span>
          )}
          {artwork && run.prompt_name ? run.prompt_name : title}
        </h3>
        <div className='flex flex-wrap items-center gap-1.5'>
          {props.inline && run.kind === 'candy' && (
            <time
              className='benchmark-result-time'
              dateTime={new Date(run.created_at * 1000).toISOString()}
            >
              {formatTimestamp(run.created_at).slice(5, 16)}
            </time>
          )}
          <StatusBadge
            variant={statuses[run.status].variant}
            label={statusLabel}
            copyable={false}
            className='benchmark-result-status'
          >
            <span className='size-1.5 shrink-0 bg-current' aria-hidden />
            {statusLabel}
          </StatusBadge>
        </div>
      </div>
      {(run.versions?.length ?? 0) > 1 && (
        <div className='flex flex-wrap items-center gap-2'>
          <Label
            htmlFor={`versions-${props.inline ? 'inline' : 'dialog'}-${props.id}`}
          >
            {t('Result versions')}
          </Label>
          <NativeSelect
            id={`versions-${props.inline ? 'inline' : 'dialog'}-${props.id}`}
            value={version ?? 'latest'}
            onChange={(event) =>
              setVersion(
                event.target.value === 'latest'
                  ? null
                  : Number(event.target.value)
              )
            }
          >
            <NativeSelectOption value='latest'>
              {t('Latest version')}
            </NativeSelectOption>
            {run.versions?.map((item) => (
              <NativeSelectOption key={item.id} value={item.id}>
                {formatTimestamp(item.created_at)} ·{' '}
                {item.manual ? t('Manual regeneration') : t('Automatic check')}{' '}
                · #{item.id}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
      )}
      <RegenerateResult
        key={run.id}
        run={run}
        onOpen={(next) => {
          setVersion(next)
          props.onOpen?.(next)
        }}
        onVersion={setVersion}
      />
      {run.kind === 'svg' && run.status === 'passed' && (
        <div className='flex flex-wrap items-center gap-2'>
          <StatusBadge
            variant={statuses[runDisplayStatus(run)].variant}
            label={svgQualityLabel(run, statuses, t)}
            copyable={false}
          />
          {!!run.reviewed_at && run.quality_reason && (
            <p className='text-muted-foreground text-xs break-words'>
              {t('Review reason')}: {run.quality_reason}
            </p>
          )}
          {!run.reviewed_at && run.quality && (
            <div className='text-muted-foreground flex flex-wrap gap-x-2 text-xs'>
              <p>{t('Automatic SVG check')}</p>
              <p>{automaticReason[run.quality_reason ?? '']}</p>
            </div>
          )}
          {!!run.reviewed_at && (
            <p className='text-muted-foreground text-xs'>
              {t('Administrator review')} · {formatTimestamp(run.reviewed_at)}
            </p>
          )}
        </div>
      )}
      {role >= ROLE.ADMIN && <ProbeMetrics run={run} inline={props.inline} />}
      {role >= ROLE.ADMIN && (
        <ResultActions
          key={`${run.id}-${run.reviewed_at ?? 0}`}
          run={run}
          onDeleted={(next) => {
            if (next) setVersion(next)
            else props.onDeleted()
          }}
        />
      )}
      {!props.inline && run.kind === 'candy' && (
        <p className='text-muted-foreground font-mono text-[11px] break-all'>
          {run.group} · {run.model} · {formatTimestamp(run.created_at)}
        </p>
      )}
      {run.kind === 'candy' && (
        <>
          {props.inline && (
            <pre className='benchmark-prompt' aria-label={t('Saved prompt')}>
              {run.prompt}
            </pre>
          )}
          <dl className='benchmark-answers'>
            <div>
              <dt className='text-muted-foreground text-xs'>
                {t('Expected answer')}
              </dt>
              <dd
                className={cn(
                  'mt-1 font-mono text-xl break-all',
                  run.expected && 'text-success'
                )}
              >
                {run.expected || '—'}
              </dd>
            </div>
            <div>
              <dt className='text-muted-foreground text-xs'>
                {props.inline ? t('Model final answer') : t('Actual answer')}
              </dt>
              <dd
                className={cn(
                  'mt-1 max-h-40 overflow-auto font-mono text-xl break-all whitespace-pre-wrap',
                  run.status === 'passed' && 'text-success',
                  run.status === 'wrong_answer' && 'text-destructive'
                )}
              >
                {run.output || '—'}
              </dd>
            </div>
          </dl>
          {candyFailed && (
            <Alert role='status' className='benchmark-candy-failure'>
              <code className='text-xs wrap-anywhere'>
                {run.error_code || statusLabel}
              </code>
            </Alert>
          )}
        </>
      )}
      {props.inline && run.kind === 'svg' && (
        <figure
          aria-label={run.prompt_name || t('SVG drawing')}
          className='benchmark-result-artwork space-y-1.5'
        >
          <div className='relative'>
            <ArtworkResult
              run={run}
              paused={!!props.paused}
              className='benchmark-inline-preview'
            />
            {run.status !== 'running' && (
              <ArtworkZoom
                label={t('View details')}
                onOpen={() => props.onOpen?.(run.id)}
              />
            )}
          </div>
          <figcaption className='benchmark-art-caption'>
            <div>
              <strong title={run.prompt_name}>
                {run.prompt_name || t('SVG drawing')}
              </strong>
              <span>{formatNumber(run.latency_ms / 1000, locale)}s</span>
            </div>
            <div>
              <time dateTime={new Date(run.created_at * 1000).toISOString()}>
                {formatTimestamp(run.created_at).slice(5, 16)}
              </time>
              <span className='truncate'>{run.group}</span>
            </div>
          </figcaption>
        </figure>
      )}
      {run.kind === 'candy' && (
        <div className='flex flex-wrap items-center gap-x-4 gap-y-2'>
          <dl className='benchmark-run-metrics'>
            <div>
              <dt className='text-muted-foreground'>{t('Latency')}</dt>
              <dd>{formatNumber(run.latency_ms / 1000, locale)} s</dd>
            </div>
            <div>
              <dt className='text-muted-foreground'>{t('Input tokens')}</dt>
              <dd>{formatNumber(run.input_tokens, locale)}</dd>
            </div>
            <div>
              <dt className='text-muted-foreground'>{t('Output tokens')}</dt>
              <dd>{formatNumber(run.output_tokens, locale)}</dd>
            </div>
          </dl>
          {props.inline && run.output && (
            <Button
              size='sm'
              variant='link'
              className='h-auto p-0'
              onClick={() => props.onOpen?.(run.id)}
            >
              {t('View original output')}
            </Button>
          )}
        </div>
      )}
      {!props.inline && run.kind === 'candy' && (
        <>
          <section className='space-y-2'>
            <div className='flex items-center justify-between'>
              <h3 className='text-sm font-medium'>{t('Saved prompt')}</h3>
              <CopyButton value={run.prompt} aria-label={t('Copy prompt')} />
            </div>
            <pre className='bg-muted/50 max-h-60 overflow-auto rounded-lg border p-4 font-mono text-xs break-words whitespace-pre-wrap'>
              {run.prompt}
            </pre>
          </section>
          <section className='space-y-2'>
            <div className='flex items-center justify-between'>
              <h3 className='text-sm font-medium'>{t('Raw output')}</h3>
              <CopyButton value={run.output} aria-label={t('Copy output')} />
            </div>
            <pre className='bg-muted/50 max-h-64 overflow-auto rounded-lg border p-4 font-mono text-xs break-words whitespace-pre-wrap'>
              {run.output || '—'}
            </pre>
          </section>
        </>
      )}
      {run.kind === 'candy' && (
        <p className='text-muted-foreground text-[11px] leading-5'>
          {t(
            'Passing rule: the final answer must exactly match {{answer}} after trimming whitespace; answers embedded in reasoning are not accepted.',
            { answer: run.expected || '—' }
          )}{' '}
          {t(
            'A group probe samples one routed channel. A passed check does not prove model identity or overall intelligence.'
          )}
        </p>
      )}
    </article>
  )
}

export function RunDetail(props: {
  selection: RunSelection
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { id, artworkIds = [id] } = props.selection
  const [index, setIndex] = useState(() => artworkIds.indexOf(id))
  // Open the actual thumbnail, even when a newer manual version exists.
  const [version, setVersion] = useState<number | null>(id)
  const query = useBenchmarkRun(artworkIds[index], version)
  const run = query.data
  const artwork = run?.kind === 'svg'
  const content = run && (
    <ResultContent
      id={artworkIds[index]}
      run={run}
      version={version}
      onVersion={setVersion}
      onDeleted={props.onClose}
    />
  )
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && props.onClose()}
      title={
        artwork ? (
          <>
            <span className='sr-only'>{t('Benchmark result')}</span>
            <span
              aria-hidden
              className='flex flex-wrap items-center gap-x-3 gap-y-1 pr-6 leading-5 wrap-anywhere'
            >
              <strong className='text-info'>{run.group}</strong>
              <span className='font-mono text-[13px]'>{run.model}</span>
              <span className='text-muted-foreground text-[13px]'>
                · {t('SVG drawing')}
              </span>
            </span>
          </>
        ) : (
          t('Benchmark result')
        )
      }
      description={
        artwork && (
          <span className='flex flex-wrap items-center gap-x-4 gap-y-1 text-xs'>
            <span className='sr-only'>
              {run.group} · {run.model} · {t('SVG drawing')}
            </span>
            <span>
              {t('Checked at')}{' '}
              <time className='text-foreground font-mono'>
                {formatTimestamp(run.created_at).replaceAll('-', '/')}
              </time>
            </span>
            <span>
              {t('Latency')}{' '}
              <span className='text-foreground font-mono'>
                {formatNumber(run.latency_ms / 1000, locale)}s
              </span>
            </span>
            <span>
              {t('Record')}{' '}
              <span className='text-foreground font-mono'>#{run.id}</span>
            </span>
            <span className='font-mono'>
              {formatNumber(index + 1, locale)} /{' '}
              {formatNumber(artworkIds.length, locale)}
            </span>
          </span>
        )
      }
      contentClassName='gap-0 overflow-hidden px-1 py-0 sm:max-w-[min(1080px,calc(100%-2rem))] sm:px-1 sm:py-0'
      headerClassName='-mx-1 gap-3 border-b px-4 py-4 sm:gap-4 sm:px-5 sm:pt-5'
      bodyClassName='px-3 py-4 sm:p-5'
    >
      {query.isPending && <LoadingState className='min-h-32' />}
      {query.isError && <ErrorState onRetry={() => void query.refetch()} />}
      {artwork ? (
        <ArtworkDetail
          key={run.id}
          run={run}
          index={index}
          total={artworkIds.length}
          onNavigate={(next) => {
            setIndex(next)
            setVersion(artworkIds[next])
          }}
        >
          {content}
        </ArtworkDetail>
      ) : (
        content
      )}
    </Dialog>
  )
}
