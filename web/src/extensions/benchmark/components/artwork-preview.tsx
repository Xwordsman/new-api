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
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  WebPreview,
  WebPreviewBody,
} from '@/components/ai-elements/web-preview'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyTitle } from '@/components/ui/empty'
import { useMediaQuery } from '@/hooks/use-media-query'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { getBenchmarkRun } from '../api'
import { useRunStatuses } from '../hooks/use-run-statuses'
import type { BenchmarkRun } from '../types'

// This is an opaque-origin sandbox. Do not add allow-same-origin, forms,
// popups, downloads or navigation permissions for model-generated documents.
const policy =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'"

// Let script-generated artwork initialize inside its existing opaque iframe.
// Freeze only still previews. Animated previews use native timing.
const freezeThumbnail = `<script>
(() => {
  const requestFrame = window.requestAnimationFrame.bind(window)
  const timers = new Set()
  let frozen = false
  window.requestAnimationFrame = callback => frozen ? 0 : requestFrame(callback)
  for (const key of ['setInterval', 'setTimeout']) {
    const schedule = window[key].bind(window)
    window[key] = (...args) => {
      if (frozen) return 0
      const id = schedule(...args)
      timers.add(id)
      return id
    }
  }
  document.addEventListener('DOMContentLoaded', () => {
    requestFrame(() => requestFrame(() => {
      frozen = true
      timers.forEach(id => clearTimeout(id))
      timers.clear()
      document.querySelectorAll('svg').forEach(svg => svg.pauseAnimations?.())
      document.getAnimations().forEach(animation => animation.pause())
    }))
  }, { once: true })
})()
</script>`

export function ArtworkPreview(props: {
  output: string
  still?: boolean
  paused: boolean
  className?: string
}) {
  const { t } = useTranslation()
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const [transform, setTransform] = useState('scale(0)')
  useEffect(() => {
    if (!host || props.paused) return
    const resize = () => {
      const width = host.clientWidth
      const height = host.clientHeight
      const scale = Math.min(width / 1200, height / 900)
      setTransform(
        `translate(${(width - 1200 * scale) / 2}px, ${(height - 900 * scale) / 2}px) scale(${scale})`
      )
    }
    resize()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(resize)
    observer.observe(host)
    return () => observer.disconnect()
  }, [host, props.paused])
  const document = useMemo(
    () =>
      `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}svg{max-width:100%;max-height:100%}</style>${props.still ? freezeThumbnail : ''}</head><body>${props.output}</body></html>`,
    [props.output, props.still]
  )
  if (props.paused) {
    // Unmounting stops JavaScript as well as CSS/SMIL animations.
    return (
      <div
        className={cn(
          'bg-muted text-muted-foreground flex h-full min-h-0 items-center justify-center rounded-sm text-xs',
          props.className
        )}
      >
        {t('Preview paused')}
      </div>
    )
  }
  return (
    <div ref={setHost} className={cn('benchmark-preview', props.className)}>
      <WebPreview className='overflow-hidden rounded-none border-0'>
        <WebPreviewBody
          title={t('SVG artwork preview')}
          srcDoc={document}
          sandbox='allow-scripts'
          referrerPolicy='no-referrer'
          allow=''
          tabIndex={-1}
          className='pointer-events-none absolute'
          style={{
            width: 1200,
            height: 900,
            transformOrigin: 'top left',
            transform,
          }}
        />
      </WebPreview>
    </div>
  )
}

export function ArtworkResult(props: {
  run: BenchmarkRun
  paused: boolean
  className: string
}) {
  const { t } = useTranslation()
  const statuses = useRunStatuses()
  const { run, paused, className } = props
  if (run.status === 'running') {
    return (
      <LoadingState
        className={cn('min-h-0', className)}
        message={t('Checking')}
      />
    )
  }
  if (run.status === 'passed' && run.output) {
    return (
      <ArtworkPreview
        output={run.output}
        paused={paused}
        className={className}
      />
    )
  }
  return (
    <Empty
      role='status'
      className={cn(
        'benchmark-artwork-failure gap-1 p-3 wrap-anywhere',
        className
      )}
    >
      <EmptyTitle className='text-xs'>{t('Failed')}</EmptyTitle>
      <EmptyDescription className='text-xs'>
        {t('No complete SVG was received for this check.')}
      </EmptyDescription>
      {run.status !== 'passed' && (
        <code className='text-muted-foreground text-[11px]'>
          {run.error_code || statuses[run.status].label}
        </code>
      )}
    </Empty>
  )
}

export function ArtworkZoom(props: { label: string; onOpen: () => void }) {
  return (
    <Button
      variant='link'
      className='benchmark-enlarge'
      aria-label={props.label}
      aria-haspopup='dialog'
      onClick={props.onOpen}
    />
  )
}

export function SavedArtwork(props: {
  id: number
  paused: boolean
  autoPlay?: boolean
  className?: string
  label?: string
  onOpen?: () => void
}) {
  const { t } = useTranslation()
  const [nearViewport, setNearViewport] = useState(
    () => typeof IntersectionObserver === 'undefined'
  )
  const [hovered, setHovered] = useState(false)
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const playing = !reduceMotion && (props.autoPlay || hovered)
  const setContainer = useCallback((container: HTMLDivElement | null) => {
    if (!container || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => {
      setNearViewport(entry?.isIntersecting ?? false)
      if (!entry?.isIntersecting) setHovered(false)
    })
    observer.observe(container)
    return () => {
      observer.disconnect()
      setNearViewport(false)
      setHovered(false)
    }
  }, [])
  const role = useAuthStore((state) => state.auth.user?.role ?? ROLE.GUEST)
  const query = useQuery({
    queryKey: ['benchmark', 'run', props.id, 'exact', role],
    queryFn: () => getBenchmarkRun(props.id),
    enabled: nearViewport && !props.paused,
    staleTime: Infinity,
  })
  const visible = nearViewport && !props.paused
  return (
    <div
      ref={setContainer}
      className={cn('relative h-full min-h-0', props.className)}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      {props.paused && <ArtworkPreview output='' paused />}
      {visible && query.isPending && (
        <LoadingState className='h-full min-h-0' />
      )}
      {visible && query.isError && (
        <ErrorState
          className='h-full min-h-0'
          onRetry={() => void query.refetch()}
        />
      )}
      {visible &&
        query.isSuccess &&
        (query.data.output ? (
          <ArtworkPreview
            still={!playing}
            output={query.data.output}
            paused={false}
            className='h-full min-h-0'
          />
        ) : (
          <EmptyState className='h-full min-h-0' />
        ))}
      {props.onOpen && !(visible && query.isError) && (
        <ArtworkZoom
          label={props.label || t('View artwork')}
          onOpen={props.onOpen}
        />
      )}
    </div>
  )
}
