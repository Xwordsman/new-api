import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  ImagePlus,
  Notebook,
  SlidersHorizontal,
} from 'lucide-react'
import { useRef, useState, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { studioKey, type Catalog, type Media, type Work } from './api'
import {
  PriceNotice,
  ReferenceInput,
  StudioModelPicker,
  StudioResult,
} from './components'
import { StudioHeading } from './gallery'
import { StudioGenerationHistory } from './generation-history'
import { choiceKey, useStudioGenerate } from './hooks'
import { aspectRatio, sizeResolution } from './image-options'
import { ImageParameters } from './image-parameters'
import { noteScenes, noteTypes } from './note-scenes'
import type { DraftUpdate } from './studio-page'
import { noteStyles, type StudioStyleTemplate } from './style-data'
import { StylePicker } from './style-picker'

const promptLimit = 8000
const requirementsLimit = 1000

type NoteDraft = {
  prompt: string
  choice?: string
  references?: Media[]
  update?: DraftUpdate
}

export function NoteComposer({
  catalog,
  initial,
  active,
}: {
  catalog: Catalog
  initial: NoteDraft
  active: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const client = useQueryClient()
  const generate = useStudioGenerate()
  const textarea = useRef<HTMLTextAreaElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const submitting = useRef(false)
  const [scene, setScene] = useState<(typeof noteScenes)[number]>(noteScenes[0])
  const [type, setType] = useState<(typeof noteTypes)[number]>(noteTypes[0])
  const [typeOpen, setTypeOpen] = useState(false)
  const [prompt, setPrompt] = useState(initial.prompt.slice(0, promptLimit))
  const [requirements, setRequirements] = useState('')
  const [coverRequirements, setCoverRequirements] = useState('')
  const [style, setStyle] = useState<StudioStyleTemplate>()
  const [textChoice, setTextChoice] = useState(initial.choice)
  const [coverChoice, setCoverChoice] = useState<string>()
  const [size, setSize] = useState<string>()
  const [quality, setQuality] = useState<string>()
  const [count, setCount] = useState('3')
  const [textOnly, setTextOnly] = useState(false)
  const [refs, setRefs] = useState<Media[]>(initial.references ?? [])
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [work, setWork] = useState<Work>()
  const [appliedUpdate, setAppliedUpdate] = useState<DraftUpdate>()

  const textModels = catalog.models.filter((model) => model.kind === 'text')
  const textModel =
    textModels.find((entry) => choiceKey(entry) === textChoice) ?? textModels[0]
  const imageModels = catalog.models.filter(
    (model) => model.kind === 'image' && (model.references ?? 0) >= refs.length
  )
  const imageModel =
    imageModels.find((entry) => choiceKey(entry) === coverChoice) ??
    imageModels.find((entry) => entry.group === textModel?.group) ??
    imageModels[0]
  const coverModel = textOnly ? undefined : imageModel
  const preferredRatio =
    size === undefined ? (style?.defaults.ratio ?? '3:4') : aspectRatio(size)
  const preferredResolution =
    quality ??
    (
      (size && sizeResolution(size)) ||
      style?.defaults.resolution ||
      '2K'
    ).toLowerCase()
  const coverSizes = coverModel?.sizes ?? []
  const coverQualities = coverModel?.qualities ?? []
  const preferredSizes = coverSizes.filter(
    (value) => aspectRatio(value) === preferredRatio
  )
  let currentSize = preferredRatio
  let currentQuality = /^\d+k$/.test(preferredResolution)
    ? preferredResolution
    : ''
  if (coverModel) {
    currentSize =
      size && coverSizes.includes(size)
        ? size
        : (preferredSizes.find(
            (value) =>
              sizeResolution(value).toLowerCase() === preferredResolution
          ) ??
          preferredSizes[0] ??
          '')
    currentQuality =
      coverQualities.find(
        (value) => value.toLowerCase() === preferredResolution
      ) ?? ''
  }
  const currentCount = Math.min(
    Number(count),
    coverModel ? coverModel.max_images || 1 : 4,
    4
  )
  const canSubmit = Boolean(
    textModel &&
    prompt.trim() &&
    !busy &&
    !uploading &&
    (textOnly || !refs.length || coverModel)
  )

  if (initial.update && initial.update !== appliedUpdate) {
    setAppliedUpdate(initial.update)
    if ('style' in initial.update) {
      setStyle(initial.update.style)
      setSize(undefined)
      setQuality(undefined)
      setCount(String(initial.update.style.defaults.count))
    }
  }

  async function submit() {
    if (!textModel || !canSubmit || submitting.current) return
    submitting.current = true
    setBusy(true)
    setWork(undefined)
    try {
      const input = [
        scene.instruction,
        'Return a title, body and hashtags in the language of the source.',
        `${t('Note type')}: ${t(type)}`,
        requirements.trim() &&
          `${t('Note requirements')}: ${requirements.trim()}`,
        prompt.trim(),
      ]
        .filter(Boolean)
        .join('\n')
      const result = await generate(textModel, 'note', input)
      setWork(result)
      if (!coverModel || result.status !== 'completed' || !result.text) return

      const coverPrompt = [
        'Design a cover set based on this note. Use the note title and keep text legible.',
        style && `Style: ${style.description}`,
        coverRequirements.trim() &&
          `${t('Cover requirements')}: ${coverRequirements.trim()}`,
        result.text.slice(0, 8000),
      ]
        .filter(Boolean)
        .join('\n\n')
      try {
        const images = await generate(coverModel, 'note', coverPrompt, {
          size: currentSize || undefined,
          quality: currentQuality || undefined,
          count: currentCount,
          references: refs.map(({ id }) => id),
          parent_id: result.id,
        })
        if (!images.media?.length) {
          toast.error(t('The note was saved, but no covers are available.'))
          return
        }
        const illustrated = { ...result, media: images.media }
        client.setQueryData([...studioKey, 'work', result.id], illustrated)
        setWork(illustrated)
      } catch (error) {
        toast.error(t('The note was saved, but cover generation failed.'), {
          description: getServerErrorMessage(error, t('Generation failed')),
        })
      }
    } catch (error) {
      toast.error(getServerErrorMessage(error, t('Generation failed')))
    } finally {
      submitting.current = false
      setBusy(false)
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

  const coverSettings = (
    <>
      {!coverModel && (
        <p className='text-muted-foreground text-xs'>
          {textOnly ? t('Generate text only') : t('No eligible image models')}
        </p>
      )}
      <NoteRequirements
        label={t('Cover requirements')}
        placeholder={t(
          'Describe the colors, composition or subjects for the cover'
        )}
        value={coverRequirements}
        onChange={setCoverRequirements}
      />
    </>
  )
  return (
    <section className='studio-creation' data-mode='note'>
      <StudioHeading
        title={t('Illustrated note')}
        description={t(
          'Turn ideas and source material into social posts and covers'
        )}
      />
      <div className='studio-composer studio-note-composer'>
        <header>
          <h3>{t('Create an illustrated note in one click')}</h3>
          <p>
            {t(
              'Turn a topic, long article or popular note into a title, body, hashtags and cover set'
            )}
          </p>
        </header>
        <div
          className='studio-scene-grid'
          role='group'
          aria-label={t('Writing scene')}
        >
          {noteScenes.map((entry) => (
            <div
              key={entry.id}
              className='studio-scene-card'
              data-active={scene.id === entry.id}
            >
              <Button
                type='button'
                variant='ghost'
                disabled={busy}
                aria-pressed={scene.id === entry.id}
                onClick={() => setScene(entry)}
              >
                <span className='studio-tile-icon'>
                  <entry.icon />
                </span>
                <span>
                  <strong>{t(entry.title)}</strong>
                  <small>
                    <b>{t(entry.badge)}</b> {t(entry.description)}
                  </small>
                </span>
              </Button>
              <Button
                type='button'
                variant='ghost'
                size='xs'
                disabled={busy}
                aria-label={`${t('Insert note example')}: ${t(entry.title)}`}
                onClick={() => {
                  setScene(entry)
                  setPrompt(t(entry.example))
                  textarea.current?.focus()
                }}
              >
                {t('Insert note example')}
              </Button>
            </div>
          ))}
        </div>
        <form
          className='studio-prompt-box studio-note-editor'
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <Textarea
            ref={textarea}
            value={prompt}
            disabled={busy}
            maxLength={promptLimit}
            aria-label={t('Prompt')}
            placeholder={t(scene.placeholder)}
            className='resize-y border-0 bg-transparent px-1 text-sm shadow-none focus-visible:ring-0 dark:bg-transparent'
            onChange={(event) => setPrompt(event.target.value)}
          />
          <div className='studio-toolbar studio-note-toolbar'>
            <ReferenceInput
              media={refs}
              limit={coverModel?.references ?? 0}
              onChange={setRefs}
              onUploadChange={setUploading}
              disabled={busy}
              pickerLabel={t('Add images')}
              customPicker={
                <>
                  <ImagePlus className='size-4' /> {t('Add images')}
                </>
              }
            />
            <Popover open={typeOpen} onOpenChange={setTypeOpen}>
              <PopoverTrigger
                disabled={busy}
                aria-label={`${t('Note type')}: ${t(type)}`}
                render={<Button type='button' size='sm' variant='ghost' />}
              >
                <Notebook /> {t(type)} <ChevronDown className='size-3' />
              </PopoverTrigger>
              <PopoverContent
                align='start'
                aria-label={t('Note type')}
                className='studio-picker studio-note-types'
              >
                {noteTypes.map((entry) => (
                  <Button
                    key={entry}
                    type='button'
                    variant={entry === type ? 'secondary' : 'ghost'}
                    size='sm'
                    aria-pressed={entry === type}
                    className='justify-between'
                    onClick={() => {
                      setType(entry)
                      setTypeOpen(false)
                    }}
                  >
                    {t(entry)} {entry === type && <Check />}
                  </Button>
                ))}
              </PopoverContent>
            </Popover>
            <Popover>
              <PopoverTrigger
                disabled={busy}
                render={<Button type='button' size='sm' variant='ghost' />}
              >
                <ClipboardList /> {t('Note requirements')}{' '}
                <ChevronDown className='size-3' />
              </PopoverTrigger>
              <PopoverContent
                align='start'
                aria-label={t('Note requirements')}
                className='studio-picker studio-parameter-picker'
              >
                <NoteRequirements
                  label={t('Note requirements')}
                  placeholder={t(
                    'Describe the audience, tone or points your note should cover'
                  )}
                  value={requirements}
                  onChange={setRequirements}
                />
              </PopoverContent>
            </Popover>
            <ImageParameters
              coverRequirements={coverSettings}
              model={coverModel}
              size={currentSize}
              quality={currentQuality}
              count={String(currentCount)}
              setSize={setSize}
              setQuality={setQuality}
              setCount={setCount}
              disabled={busy}
            />
            <StylePicker
              target='note'
              style={style?.title}
              selectedTemplateId={style?.id}
              onChange={setStyle}
              disabled={busy}
            />
            <Popover>
              <PopoverTrigger
                disabled={busy || uploading}
                render={<Button type='button' size='sm' variant='ghost' />}
              >
                <SlidersHorizontal /> {t('Advanced')}{' '}
                <ChevronDown className='size-3' />
              </PopoverTrigger>
              <PopoverContent
                align='start'
                aria-label={t('Advanced')}
                className='studio-picker studio-parameter-picker studio-note-advanced'
              >
                <div
                  className='studio-parameter-field'
                  role='group'
                  aria-label={t('Writing model')}
                >
                  <span>{t('Writing model')}</span>
                  <StudioModelPicker
                    choices={textModels}
                    value={textModel}
                    emptyMessage={t('No eligible text models')}
                    onChange={(model) => setTextChoice(choiceKey(model))}
                  />
                </div>
                <div
                  className='studio-parameter-field'
                  role='group'
                  aria-label={t('Cover image model')}
                >
                  <span>{t('Cover image model')}</span>
                  <StudioModelPicker
                    choices={imageModels}
                    value={imageModel}
                    emptyMessage={t('No eligible image models')}
                    disabled={textOnly}
                    onChange={(model) => setCoverChoice(choiceKey(model))}
                  />
                </div>
                <label className='flex items-center gap-2 text-sm'>
                  <Checkbox
                    checked={textOnly || !imageModel}
                    disabled={!imageModel}
                    onCheckedChange={setTextOnly}
                  />
                  {t('Generate text only')}
                </label>
              </PopoverContent>
            </Popover>
            <div className='studio-note-send'>
              <span>
                {formatNumber(prompt.length, locale)}/
                {formatNumber(promptLimit, locale)}
              </span>
              <Button
                type='submit'
                disabled={!canSubmit}
                size='icon'
                className='studio-primary studio-submit rounded-full'
                aria-label={t(busy ? 'Generating…' : 'Generate')}
                title={!textModel ? t('No eligible text models') : undefined}
              >
                <ArrowUp />
              </Button>
            </div>
          </div>
        </form>
        <div className='studio-note-billing'>
          <PriceNotice calls={coverModel ? 2 : 1} />
          {!coverModel && <span>{t('Generate text only')}</span>}
        </div>
        {work && (
          <div className='studio-generation-result'>
            <StudioResult work={work} />
          </div>
        )}
        <section className='studio-inspiration studio-note-inspiration'>
          <div className='flex items-center justify-between gap-2'>
            <h4>{t('Cover styles')}</h4>
            <div className='flex items-center gap-1'>
              <Button
                type='button'
                variant='ghost'
                size='icon-sm'
                aria-label={t('Previous')}
                onClick={() => scrollStyles(-1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                type='button'
                variant='ghost'
                size='icon-sm'
                aria-label={t('Next')}
                onClick={() => scrollStyles(1)}
              >
                <ChevronRight />
              </Button>
            </div>
          </div>
          <div ref={strip} className='studio-inspiration-strip'>
            {noteStyles.map((entry) => (
              <Button
                key={entry.id}
                type='button'
                variant='outline'
                className='studio-mini-template'
                disabled={busy}
                aria-pressed={style?.id === entry.id}
                onClick={() =>
                  setStyle(style?.id === entry.id ? undefined : entry)
                }
              >
                <span>
                  <img
                    src={`/studio/templates/${entry.image}`}
                    alt=''
                    loading='lazy'
                    decoding='async'
                  />
                  {style?.id === entry.id && (
                    <span className='studio-style-check'>
                      <Check />
                    </span>
                  )}
                </span>
                <span className='truncate'>{entry.title}</span>
              </Button>
            ))}
          </div>
        </section>
        <StudioGenerationHistory
          active={active}
          source='note'
          kind='text'
          currentId={work?.id}
          pending={busy}
        />
      </div>
    </section>
  )
}

function NoteRequirements({
  label,
  placeholder,
  value,
  onChange,
}: Pick<ComponentProps<typeof Textarea>, 'placeholder'> & {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  return (
    <label className='studio-note-requirements'>
      <span>{label}</span>
      <Textarea
        aria-label={label}
        placeholder={placeholder}
        value={value}
        maxLength={requirementsLimit}
        onChange={(event) => onChange(event.target.value)}
      />
      <small aria-hidden='true'>
        {formatNumber(value.length, locale)}/
        {formatNumber(requirementsLimit, locale)}
      </small>
    </label>
  )
}
