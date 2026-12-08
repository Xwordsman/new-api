import { Pencil, RotateCw, Trash2 } from 'lucide-react'
import { useEffect, useId, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { Work } from './api'
import { useStudioWork } from './hooks'
import { aspectRatio, sizeResolution } from './image-options'
import { StudioWorkMedia, type StillImageActions } from './work-media'

const imageStatus = {
  running: 'Generating…',
  completed: 'Completed',
  failed: 'Generation failed',
  unavailable: 'The model responded, but the result could not be saved',
  queued: 'Waiting for video',
  archiving: 'Saving video…',
} as const

export function ImageTask({
  work,
  local = false,
  active,
  error,
  imageActions,
  canRegenerate,
  disabled,
  onEdit,
  onRegenerate,
  onDelete,
}: {
  work: Work
  local?: boolean
  active: boolean
  error?: string
  imageActions: StillImageActions
  canRegenerate: (work: Work) => boolean
  disabled: boolean
  onEdit: (work: Work) => void
  onRegenerate: (work: Work) => void
  onDelete: (work: Work) => void
}) {
  const { t, i18n } = useTranslation()
  const current = useStudioWork(
    !local && active && work.status === 'running' ? work.id : '',
    !local && active && work.status === 'running' ? work : undefined
  )
  const result = current.data ?? work
  const running = result.status === 'running'
  const [expanded, setExpanded] = useState(false)
  const promptID = useId()
  const locale = toIntlLocale(i18n.resolvedLanguage ?? i18n.language)
  const size = result.parameters?.size ?? ''
  const ratio = aspectRatio(size)
  const resolution =
    result.parameters?.quality?.toUpperCase() || sizeResolution(size)
  const count = result.parameters?.count || result.media?.length || 1
  const label = t(imageStatus[result.status])
  const cssRatio = /^\d+:\d+$/.test(ratio) ? ratio.replace(':', '/') : '1'
  const created =
    result.created_at > 0 ? new Date(result.created_at * 1000) : undefined
  const cards = { '--studio-task-ratio': cssRatio } as CSSProperties

  return (
    <div className='studio-image-task'>
      <div className='studio-image-task-prompt'>
        <p id={promptID} data-expanded={expanded || undefined}>
          {result.prompt}
        </p>
        <Button
          size='sm'
          variant='ghost'
          aria-controls={promptID}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {t(expanded ? 'Collapse' : 'Expand')}
        </Button>
      </div>
      <div className='studio-image-task-meta'>
        <div className='studio-image-task-parameters'>
          <span>{result.model}</span>
          {ratio && <span>{ratio}</span>}
          {resolution && <span>{resolution}</span>}
          <span>
            {t('{{number}} img', { number: formatNumber(count, locale) })}
          </span>
        </div>
        <div className='studio-image-task-state'>
          <span role='status' data-status={result.status}>
            {label}
          </span>
          {created && (
            <time
              dateTime={created.toISOString()}
              title={new Intl.DateTimeFormat(locale, {
                dateStyle: 'medium',
                timeStyle: 'short',
              }).format(created)}
            >
              {new Intl.DateTimeFormat(locale, {
                hour: 'numeric',
                minute: 'numeric',
              }).format(created)}
            </time>
          )}
        </div>
      </div>
      {(running ||
        Boolean(result.media?.length) ||
        error ||
        current.isError) && (
        <div className='studio-image-task-results' style={cards}>
          {running &&
            Array.from({ length: Math.min(count, 4) }, (_, index) => (
              <div className='studio-image-task-placeholder' key={index}>
                {index === 0 && (
                  <>
                    <span aria-hidden='true'>{label}</span>
                    <ElapsedTime start={result.created_at} active={active} />
                  </>
                )}
              </div>
            ))}
          {result.media?.map((media) => (
            <StudioWorkMedia
              key={media.id}
              work={result}
              media={media}
              imageActions={imageActions}
            />
          ))}
          {error && <p className='text-destructive p-2 text-sm'>{error}</p>}
          {current.isError && (
            <Button
              variant='outline'
              size='sm'
              onClick={() => void current.refetch()}
            >
              {t('Retry')}
            </Button>
          )}
        </div>
      )}
      <div className='studio-image-task-actions'>
        <Button
          variant='ghost'
          size='sm'
          disabled={disabled || running || !canRegenerate(result)}
          onClick={() => onRegenerate(result)}
          title={t('Generate again (one paid request)')}
        >
          <RotateCw /> {t('Generate again')}
        </Button>
        <Button
          variant='ghost'
          size='sm'
          disabled={disabled || running}
          onClick={() => onEdit(result)}
        >
          <Pencil /> {t('Edit again')}
        </Button>
        <Button
          variant='ghost'
          size='icon-sm'
          aria-label={t('Delete work')}
          title={t('Delete work')}
          className='ms-auto'
          disabled={running}
          onClick={() => onDelete(result)}
        >
          <Trash2 />
        </Button>
      </div>
    </div>
  )
}

function ElapsedTime({ start, active }: { start: number; active: boolean }) {
  const { t } = useTranslation()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  const seconds = Math.max(Math.floor(now / 1000) - start, 0)
  const elapsed = [Math.floor(seconds / 60), seconds % 60]
    .map((part) => String(part).padStart(2, '0'))
    .join(':')
  return (
    <span className='font-mono tabular-nums' aria-label={t('Elapsed time')}>
      {elapsed}
    </span>
  )
}
