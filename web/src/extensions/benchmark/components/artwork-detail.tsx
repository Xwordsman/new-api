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
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CodeXml,
  Pause,
  Play,
} from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { BenchmarkRun } from '../types'
import { ArtworkPreview } from './artwork-preview'

export function ArtworkDetail(props: {
  run: BenchmarkRun
  index: number
  total: number
  onNavigate: (index: number) => void
  children: ReactNode
}) {
  const { run, index, total } = props
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [paused, setPaused] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const reply = useRef<HTMLButtonElement>(null)

  function toggleReply(open: boolean) {
    setExpanded(open)
    if (!open) return
    requestAnimationFrame(() => {
      reply.current?.focus({ preventScroll: true })
      reply.current?.scrollIntoView?.({ block: 'start' })
    })
  }

  const metrics = [
    {
      code: 'LATENCY',
      label: t('Latency'),
      value: `${formatNumber(run.latency_ms / 1000, locale)}s`,
    },
    {
      code: 'INPUT',
      label: t('Input tokens'),
      value: formatNumber(run.input_tokens, locale),
    },
    {
      code: 'OUTPUT',
      label: t('Output tokens'),
      value: formatNumber(run.output_tokens, locale),
    },
  ]
  return (
    <div className='space-y-4'>
      {(run.output || total > 1) && (
        <div className='benchmark-stage'>
          {run.output && (
            <ArtworkPreview
              output={run.output}
              paused={paused}
              className='benchmark-stage-artwork'
            />
          )}
          {total > 1 && (
            <>
              <Button
                variant='secondary'
                size='icon-sm'
                className='benchmark-stage-arrow left-1 sm:left-2.5'
                aria-label={t('Previous artwork')}
                disabled={index === 0}
                onClick={() => props.onNavigate(index - 1)}
              >
                <ChevronLeft aria-hidden />
              </Button>
              <Button
                variant='secondary'
                size='icon-sm'
                className='benchmark-stage-arrow right-1 sm:right-2.5'
                aria-label={t('Next artwork')}
                disabled={index === total - 1}
                onClick={() => props.onNavigate(index + 1)}
              >
                <ChevronRight aria-hidden />
              </Button>
            </>
          )}
          {run.output && (
            <>
              <Button
                variant='ghost'
                size='icon-sm'
                className='benchmark-stage-action left-2.5'
                aria-label={paused ? t('Resume previews') : t('Pause previews')}
                onClick={() => setPaused(!paused)}
              >
                {paused ? <Play aria-hidden /> : <Pause aria-hidden />}
              </Button>
              <Button
                variant='ghost'
                size='sm'
                className='benchmark-stage-action right-2.5 text-xs'
                onClick={() => toggleReply(true)}
              >
                <CodeXml aria-hidden />
                {t('View original HTML')}
              </Button>
            </>
          )}
        </div>
      )}
      {props.children}
      <section className='space-y-2.5'>
        <div className='flex items-center justify-between gap-2'>
          <h3 className='text-[13px] font-semibold'>
            <span
              className='text-info mr-2 font-mono text-[10px] tracking-wide'
              aria-hidden
            >
              PROMPT
            </span>
            {t('SVG test prompt')}
          </h3>
          <CopyButton
            value={run.prompt}
            size='sm'
            className='text-muted-foreground text-xs'
            aria-label={t('Copy prompt')}
          >
            <span className='hidden sm:inline'>{t('Copy prompt')}</span>
          </CopyButton>
        </div>
        <pre className='bg-muted/50 max-h-72 overflow-auto rounded-xl border px-3.5 py-2.5 font-sans text-[13px] leading-6 wrap-anywhere whitespace-pre-wrap'>
          {run.prompt || '—'}
        </pre>
      </section>
      <section className='space-y-3'>
        <h3 className='text-[13px] font-semibold'>
          <span
            className='text-info mr-2 font-mono text-[10px] tracking-wide'
            aria-hidden
          >
            METRICS
          </span>
          {t('Call metrics')}
        </h3>
        <dl className='grid grid-cols-3 divide-x rounded-xl border'>
          {metrics.map((metric) => (
            <div key={metric.code} className='min-w-0 px-2 py-2.5 sm:px-3.5'>
              <dt className='text-muted-foreground text-[11px]'>
                <span
                  aria-hidden
                  className='mr-1 hidden font-mono text-[10px] sm:inline'
                >
                  {metric.code}
                </span>
                {metric.label}
              </dt>
              <dd className='mt-0.5 font-mono text-xs wrap-anywhere sm:text-sm'>
                {metric.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      {run.output && (
        <Collapsible
          open={expanded}
          onOpenChange={toggleReply}
          className='overflow-hidden rounded-xl border'
        >
          <div className='flex items-center gap-2 p-0.5 pr-2'>
            <CollapsibleTrigger
              ref={reply}
              className='group hover:bg-muted focus-visible:outline-ring flex min-h-7 flex-1 items-center gap-1 rounded-lg px-2 text-left text-xs font-semibold'
            >
              <ChevronDown
                aria-hidden
                className='size-3.5 shrink-0 transition-transform group-data-[panel-open]:rotate-180'
              />
              {t('Model response (archived)')}
            </CollapsibleTrigger>
            <span className='text-muted-foreground font-mono text-[11px]'>
              {formatNumber(run.output.length, locale)} {t('characters')}
            </span>
            <CopyButton
              className='size-7'
              value={run.output}
              aria-label={t('Copy output')}
            />
          </div>
          <CollapsibleContent>
            <pre
              tabIndex={0}
              aria-label={t('Raw output')}
              className='bg-muted/50 max-h-[min(46dvh,340px)] overflow-auto overscroll-contain border-t px-3.5 py-2.5 font-mono text-xs leading-5 whitespace-pre'
            >
              {run.output}
            </pre>
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  )
}
