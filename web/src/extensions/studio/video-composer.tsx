import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Sparkles,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { studioKey, type Catalog, type Media, type Work } from './api'
import {
  PriceNotice,
  ReferenceInput,
  StudioModelPicker,
  StudioResult,
} from './components'
import { StudioHeading } from './gallery'
import { choiceKey, useStudioGenerate } from './hooks'
import type { DraftUpdate } from './studio-page'
import { StudioQueueBadge } from './studio-queue-badge'
import { styles, type StudioStyleTemplate } from './style-data'
import { StylePicker } from './style-picker'
import { supportedVideoModes, videoModes } from './video-modes'
import {
  defaultVideoSize,
  resolveVideoSize,
  videoSize,
  type VideoSize,
} from './video-options'
import { VideoParameters } from './video-parameters'

const videoStyles = styles.filter((style) => style.target === 'video')

type VideoDraft = {
  prompt: string
  choice?: string
  size?: string
  seconds?: string
  quality?: string
  references?: Media[]
  update?: DraftUpdate
}

export function VideoComposer({
  catalog,
  initial,
  active,
}: {
  catalog: Catalog
  initial: VideoDraft
  active: boolean
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const generate = useStudioGenerate()
  const textarea = useRef<HTMLTextAreaElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const submitting = useRef(false)
  const [mode, setMode] = useState<(typeof videoModes)[number]>(() => {
    if (initial.references?.length) {
      return videoModes[Math.min(initial.references.length, 2)]
    }
    const available = catalog.models.filter((entry) => entry.kind === 'video')
    return (
      videoModes.find(({ id }) =>
        available.some((entry) => supportedVideoModes(entry).includes(id))
      ) ?? videoModes[0]
    )
  })
  const [frames, setFrames] = useState<[Media?, Media?]>([
    initial.references?.[0],
    initial.references?.[1],
  ])
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [prompt, setPrompt] = useState(initial.prompt)
  const [preferred, setPreferred] = useState(initial.choice)
  const [size, setSize] = useState<VideoSize | undefined>(() =>
    initial.size ? videoSize(initial.size) : undefined
  )
  const [seconds, setSeconds] = useState(initial.seconds ?? '')
  const [count, setCount] = useState(1)
  const [results, setResults] = useState<Work[]>([])
  const [style, setStyle] = useState<StudioStyleTemplate>()
  const [appliedUpdate, setAppliedUpdate] = useState<VideoDraft['update']>()

  const { references, id: modeID } = mode
  const choices = catalog.models.filter(
    (entry) =>
      entry.kind === 'video' && supportedVideoModes(entry).includes(modeID)
  )
  const model =
    choices.find((entry) => choiceKey(entry) === preferred) ?? choices[0]
  const textModels = catalog.models.filter((entry) => entry.kind === 'text')
  const textModel =
    textModels.find((entry) => entry.group === model?.group) ?? textModels[0]
  const sizes = (model?.sizes ?? []).map(videoSize)
  let currentSize: VideoSize | undefined
  if (!model) {
    currentSize = size ?? defaultVideoSize
  } else if (size || !model.automatic) {
    currentSize = resolveVideoSize(sizes, size ?? defaultVideoSize)
  }
  const currentSeconds = model?.seconds?.includes(seconds) ? seconds : ''
  const refs = frames
    .slice(0, references)
    .filter((frame) => frame !== undefined)
  const canSubmit = Boolean(
    model && prompt.trim() && refs.length === references && !uploading && !busy
  )

  function applyStyle(next: StudioStyleTemplate | undefined) {
    setStyle(next)
    if (!next) return
    setSize({
      ratio: next.defaults.ratio,
      resolution: next.defaults.resolution.toUpperCase(),
      value: '',
    })
    setCount(next.defaults.count === 2 ? 2 : 1)
  }

  if (initial.update && initial.update !== appliedUpdate) {
    setAppliedUpdate(initial.update)
    if ('style' in initial.update) applyStyle(initial.update.style)
  }

  function pickStyle(next?: StudioStyleTemplate) {
    applyStyle(next)
    if (next) requestAnimationFrame(() => textarea.current?.focus())
  }

  async function submit() {
    if (!model || !canSubmit || submitting.current) return
    submitting.current = true
    setBusy(true)
    setResults([])
    const options = {
      size: currentSize?.value || undefined,
      quality:
        initial.quality && model.qualities?.includes(initial.quality)
          ? initial.quality
          : undefined,
      seconds: currentSeconds || undefined,
      references: refs.map(({ id }) => id),
    }
    const input = style
      ? `${prompt.trim()}\n\n${style.description}`
      : prompt.trim()
    try {
      for (let i = 0; i < count; i++) {
        try {
          const work = await generate(model, 'video', input, options)
          setResults((previous) => [...previous, work])
        } catch (error) {
          toast.error(getServerErrorMessage(error, t('Generation failed')))
        }
      }
    } finally {
      submitting.current = false
      setBusy(false)
      void client.invalidateQueries({ queryKey: [...studioKey, 'queue'] })
    }
  }

  async function optimize() {
    if (!textModel || !prompt.trim() || submitting.current) return
    submitting.current = true
    setBusy(true)
    try {
      const work = await generate(
        textModel,
        'optimize',
        `${t('Rewrite this as a detailed creative prompt. Return only the revised prompt:')}\n${prompt}`
      )
      if (work.text) setPrompt(work.text.slice(0, 12000))
    } catch (error) {
      toast.error(getServerErrorMessage(error, t('Generation failed')))
    } finally {
      submitting.current = false
      setBusy(false)
      void client.invalidateQueries({ queryKey: [...studioKey, 'queue'] })
    }
  }

  function scrollStyles(direction: number) {
    const list = strip.current
    if (!list) return
    list.scrollBy({
      left: direction * list.clientWidth * 0.75,
      behavior: 'smooth',
    })
  }

  return (
    <section className='studio-creation' data-mode='video'>
      <StudioHeading title={t('Generate video')}>
        {active && <StudioQueueBadge />}
      </StudioHeading>
      <div className='studio-composer studio-video-composer'>
        <header>
          <h3>{t('Bring your scene to life')}</h3>
          <p>
            {t('Create videos with text, an image, or first and last frames')}
          </p>
        </header>
        <form
          className='studio-prompt-box'
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <div
            className='studio-segmented studio-video-modes'
            role='group'
            aria-label={t('Generation mode')}
          >
            {videoModes.map((option) => (
              <Button
                key={option.id}
                type='button'
                variant='ghost'
                size='sm'
                aria-pressed={mode.id === option.id}
                disabled={busy || uploading}
                onClick={() => setMode(option)}
              >
                {t(option.label)}
              </Button>
            ))}
          </div>
          <div className='studio-entry'>
            {mode.references > 0 && (
              <div className='studio-video-frames'>
                {(mode.id === 'frames'
                  ? [t('First frame'), t('Last frame')]
                  : [t('Reference image')]
                ).map((label, index) => (
                  <ReferenceInput
                    key={label}
                    slotLabel={label}
                    media={frames[index] ? [frames[index]] : []}
                    limit={1}
                    onChange={([frame]) =>
                      setFrames((previous) =>
                        index === 0
                          ? [frame, previous[1]]
                          : [previous[0], frame]
                      )
                    }
                    onUploadChange={setUploading}
                    disabled={busy || uploading}
                  />
                ))}
              </div>
            )}
            <Textarea
              ref={textarea}
              value={prompt}
              disabled={busy}
              onChange={(event) => setPrompt(event.target.value)}
              maxLength={12000}
              aria-label={t('Prompt')}
              placeholder={t(mode.placeholder)}
              className='resize-y border-0 bg-transparent px-2 text-sm shadow-none focus-visible:ring-0 dark:bg-transparent'
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault()
                  if (!event.repeat) event.currentTarget.form?.requestSubmit()
                }
              }}
            />
          </div>
          <div className='studio-toolbar'>
            <StudioModelPicker
              key={modeID}
              choices={choices}
              value={model}
              disabled={busy || uploading}
              emptyMessage={t('No video model supports this mode')}
              onChange={(next) => setPreferred(choiceKey(next))}
            />
            <VideoParameters
              sizes={sizes}
              size={currentSize}
              onDefaultSize={
                model?.automatic ? () => setSize(undefined) : undefined
              }
              ratioFromFrames={Boolean(model?.automatic && modeID === 'frames')}
              durations={model?.seconds ?? []}
              seconds={currentSeconds}
              count={count}
              onSize={setSize}
              onSeconds={setSeconds}
              onCount={setCount}
              disabled={busy}
            />
            <StylePicker
              target='video'
              style={style?.title}
              selectedTemplateId={style?.id}
              onChange={pickStyle}
              disabled={busy}
            />
            <Button
              type='button'
              size='sm'
              variant='ghost'
              disabled={busy || !textModel || !prompt.trim()}
              onClick={() => void optimize()}
              title={t('Optimize prompt (one paid text call)')}
            >
              <Sparkles /> {t('Optimize prompt')}
            </Button>
            <Button
              type='submit'
              disabled={!canSubmit}
              size='icon'
              className='studio-primary studio-submit rounded-full'
              title={t(busy ? 'Generating…' : 'Generate')}
              aria-label={t(busy ? 'Generating…' : 'Generate')}
            >
              <ArrowUp />
            </Button>
          </div>
          <PriceNotice calls={count} />
        </form>
        {results.length > 0 && (
          <div className='mt-6 grid gap-4' aria-live='polite'>
            {results.map((work) => (
              <StudioResult key={work.id} work={work} />
            ))}
          </div>
        )}
        <section className='studio-inspiration studio-video-inspiration'>
          <div className='flex items-center justify-between gap-2'>
            <h4>{t('Video styles')}</h4>
            <div className='flex items-center gap-1'>
              <Button
                type='button'
                variant='outline'
                size='icon-sm'
                aria-label={t('Previous')}
                onClick={() => scrollStyles(-1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                type='button'
                variant='outline'
                size='icon-sm'
                aria-label={t('Next')}
                onClick={() => scrollStyles(1)}
              >
                <ChevronRight />
              </Button>
            </div>
          </div>
          <div
            className='studio-inspiration-strip studio-video-strip'
            ref={strip}
          >
            {videoStyles.map((entry) => (
              <Button
                key={entry.id}
                type='button'
                variant='ghost'
                className='studio-video-style-card'
                disabled={busy}
                aria-pressed={style?.id === entry.id}
                onClick={() =>
                  pickStyle(style?.id === entry.id ? undefined : entry)
                }
              >
                <img
                  src={`/studio/templates/${entry.image}`}
                  alt=''
                  loading='lazy'
                  decoding='async'
                />
                <span className='studio-video-style-caption'>
                  {entry.title}
                </span>
                {style?.id === entry.id && (
                  <span className='studio-style-check'>
                    <Check />
                  </span>
                )}
              </Button>
            ))}
          </div>
        </section>
      </div>
    </section>
  )
}
