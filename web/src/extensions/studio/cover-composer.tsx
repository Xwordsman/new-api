import { Check, ImageIcon, Sparkles } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { getServerErrorMessage } from '@/lib/server-error-message'

import type { Catalog, Media, Work } from './api'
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
import { AspectRatioOptions, ParameterOptions } from './parameter-options'
import type { DraftUpdate } from './studio-page'
import { StudioQueueBadge } from './studio-queue-badge'
import { coverStyles, type StudioStyleTemplate } from './style-data'

const headlineLimit = 40
const subtitleLimit = 60
const detailsLimit = 1000
const ratios = ['', '1:1', '3:4', '4:3', '9:16', '16:9', '2:3', '3:2', '21:9']
const resolutions = ['1K', '2K', '4K']
const coverInstruction =
  'Design a cover. Render the given main title and optional subtitle exactly as written. Keep them legible, and do not render the design instructions as text.'

type CoverDraft = {
  prompt: string
  coverTitle?: string
  choice?: string
  size?: string
  quality?: string
  count?: number
  references?: Media[]
  update?: DraftUpdate
}

export function CoverComposer({
  catalog,
  initial,
  active,
}: {
  catalog: Catalog
  initial: CoverDraft
  active: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const generate = useStudioGenerate()
  const submitting = useRef(false)
  const [copy, setCopy] = useState(() => {
    if (initial.coverTitle) {
      return {
        headline: initial.coverTitle.slice(0, headlineLimit),
        subtitle: '',
        details: initial.prompt.slice(0, detailsLimit),
        style: undefined,
      }
    }
    const [body, instructions] = initial.prompt.split(`\n\n${coverInstruction}`)
    const [first, ...lines] = body.split('\n')
    const languages = ['en', ...Object.keys(i18n.services.resourceStore.data)]
    const title = languages
      .map((lng) => `${t('Main title', { lng })}: `)
      .find((prefix) => first.startsWith(prefix))
    const subtitle =
      title &&
      languages
        .map((lng) => `${t('Subtitle', { lng })}: `)
        .find((prefix) => lines[0]?.startsWith(prefix))
    return {
      headline: title
        ? first.slice(title.length, title.length + headlineLimit)
        : '',
      subtitle: subtitle
        ? (lines.shift() ?? '').slice(
            subtitle.length,
            subtitle.length + subtitleLimit
          )
        : '',
      details: (title ? lines.join('\n').trim() : body).slice(0, detailsLimit),
      style: coverStyles.find(
        (entry) => instructions === `\n${entry.description}`
      ),
    }
  })
  const [style, setStyle] = useState<StudioStyleTemplate | undefined>(
    copy.style
  )
  const [choice, setChoice] = useState(initial.choice)
  const [preferredSize, setPreferredSize] = useState(initial.size ?? '3:4')
  const [preferredResolution, setPreferredResolution] = useState(
    initial.quality?.toUpperCase() || sizeResolution(initial.size ?? '') || '2K'
  )
  const [preferredCount, setPreferredCount] = useState(initial.count ?? 2)
  const [refs, setRefs] = useState(initial.references ?? [])
  const [uploading, setUploading] = useState(false)
  const [pending, setPending] = useState<'generate' | 'optimize'>()
  const [work, setWork] = useState<Work>()
  const [appliedUpdate, setAppliedUpdate] = useState<DraftUpdate>()
  const busy = Boolean(pending || uploading)
  const choices = catalog.models.filter(
    (entry) => entry.kind === 'image' && (entry.references ?? 0) >= refs.length
  )
  const model =
    choices.find((entry) => choiceKey(entry) === choice) ?? choices[0]
  const textModels = catalog.models.filter((entry) => entry.kind === 'text')
  const textModel =
    textModels.find((entry) => entry.group === model?.group) ?? textModels[0]

  if (initial.update && initial.update !== appliedUpdate) {
    setAppliedUpdate(initial.update)
    if ('style' in initial.update) {
      const template = initial.update.style
      setStyle(template)
      setPreferredSize(template.defaults.ratio)
      setPreferredResolution(template.defaults.resolution.toUpperCase())
      setPreferredCount(template.defaults.count)
    }
  }

  const sizes = model ? (model.sizes ?? []) : ratios.filter(Boolean)
  const supportedRatios = new Set(sizes.map(aspectRatio))
  const wantedRatio = aspectRatio(preferredSize)
  const ratio = supportedRatios.has(wantedRatio) ? wantedRatio : ''
  const candidates = sizes.filter((size) => aspectRatio(size) === ratio)
  const resolutionQualities = model
    ? (model.qualities ?? []).filter((value) => /^\d+k$/i.test(value))
    : resolutions
  const selectedQuality = resolutionQualities.find(
    (value) => value.toUpperCase() === preferredResolution
  )
  const size = resolutionQualities.length
    ? (candidates.find((value) => value === preferredSize) ??
      candidates[0] ??
      '')
    : (candidates.find(
        (value) => sizeResolution(value) === preferredResolution
      ) ??
      candidates.find((value) => value === preferredSize) ??
      candidates[0] ??
      '')
  const quality =
    selectedQuality ??
    model?.qualities?.find(
      (value) => value.toUpperCase() === initial.quality?.toUpperCase()
    )
  const resolution = resolutionQualities.length
    ? (selectedQuality?.toUpperCase() ?? '')
    : sizeResolution(size)
  const availableResolutions = resolutionQualities.length
    ? resolutionQualities.map((value) => value.toUpperCase())
    : (ratio ? candidates : sizes).map(sizeResolution).filter(Boolean)
  const maxImages = model ? Math.min(4, model.max_images || 1) : 4
  const count = Math.max(1, Math.min(preferredCount, maxImages))
  const canSubmit = Boolean(model && copy.headline.trim() && !busy)
  const canOptimize = Boolean(textModel && copy.details.trim() && !busy)

  async function submit() {
    if (!model || !canSubmit || submitting.current) return
    submitting.current = true
    setPending('generate')
    try {
      const input = [
        `${t('Main title')}: ${copy.headline.trim()}`,
        copy.subtitle.trim() && `${t('Subtitle')}: ${copy.subtitle.trim()}`,
        copy.details.trim(),
      ]
        .filter(Boolean)
        .join('\n')
      const prompt = `${input}\n\n${coverInstruction}${style ? `\n${style.description}` : ''}`
      const result = await generate(model, 'cover', prompt, {
        size: size || undefined,
        quality,
        count,
        references: refs.map(({ id }) => id),
      })
      setWork(result)
    } catch (error) {
      toast.error(getServerErrorMessage(error, t('Generation failed')))
    } finally {
      submitting.current = false
      setPending(undefined)
    }
  }

  async function optimize() {
    if (!textModel || !canOptimize || submitting.current) return
    submitting.current = true
    setPending('optimize')
    try {
      const result = await generate(
        textModel,
        'optimize',
        `${t('Rewrite this as a detailed creative prompt. Return only the revised prompt:')}\n${copy.details.trim()}`
      )
      const description = result.status === 'completed' && result.text?.trim()
      if (description) {
        setCopy((current) => ({
          ...current,
          details: description.slice(0, detailsLimit),
        }))
      } else {
        toast.error(t('Generation failed'))
      }
    } catch (error) {
      toast.error(getServerErrorMessage(error, t('Generation failed')))
    } finally {
      submitting.current = false
      setPending(undefined)
    }
  }

  return (
    <section className='studio-creation' data-mode='cover'>
      <StudioHeading
        title={t('Cover design')}
        description={t(
          'Add a title and choose a style to generate covers in batches'
        )}
        showAccount={active}
      >
        {active && <StudioQueueBadge />}
      </StudioHeading>
      <div className='studio-cover-layout'>
        <form
          className='studio-prompt-box studio-cover-form'
          aria-label={t('Cover settings')}
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <div className='studio-cover-fields'>
            <label className='studio-cover-field'>
              <span>
                {t('Main title')}{' '}
                <b className='text-destructive' aria-hidden='true'>
                  *
                </b>
                <small aria-hidden='true'>
                  {formatNumber(copy.headline.length, locale)}/
                  {formatNumber(headlineLimit, locale)}
                </small>
              </span>
              <Input
                value={copy.headline}
                onChange={(event) =>
                  setCopy({ ...copy, headline: event.target.value })
                }
                placeholder={t(
                  'Example: 7 habits to save money on a monthly salary of 5,000'
                )}
                maxLength={headlineLimit}
                required
                disabled={busy}
              />
            </label>
            <label className='studio-cover-field'>
              <span>
                {t('Subtitle')}
                <small aria-hidden='true'>
                  {formatNumber(copy.subtitle.length, locale)}/
                  {formatNumber(subtitleLimit, locale)}
                </small>
              </span>
              <Input
                value={copy.subtitle}
                onChange={(event) =>
                  setCopy({ ...copy, subtitle: event.target.value })
                }
                placeholder={t('Optional, e.g. How I saved 30,000 in a year')}
                maxLength={subtitleLimit}
                disabled={busy}
              />
            </label>
            <label className='studio-cover-field'>
              <span>
                {t('Additional details')}
                <small aria-hidden='true'>
                  {formatNumber(copy.details.length, locale)}/
                  {formatNumber(detailsLimit, locale)}
                </small>
              </span>
              <Textarea
                value={copy.details}
                onChange={(event) =>
                  setCopy({ ...copy, details: event.target.value })
                }
                placeholder={t(
                  'Visual elements, colors, people or products, e.g. coffee and a notebook on a desk, in cream tones'
                )}
                maxLength={detailsLimit}
                disabled={busy}
              />
            </label>
            <div className='studio-cover-field'>
              <span>{t('Cover style')}</span>
              <div
                className='studio-cover-styles'
                role='group'
                aria-label={t('Cover styles')}
              >
                {coverStyles.map((entry) => (
                  <Button
                    key={entry.id}
                    type='button'
                    variant='ghost'
                    disabled={busy}
                    aria-pressed={style?.id === entry.id}
                    onClick={() =>
                      setStyle(style?.id === entry.id ? undefined : entry)
                    }
                  >
                    <span className='studio-cover-thumbnail'>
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
                    <span className='studio-cover-style-name'>
                      {entry.title}
                    </span>
                  </Button>
                ))}
              </div>
            </div>
            <fieldset disabled={busy} className='studio-cover-parameters'>
              <AspectRatioOptions
                label={t('Aspect ratio')}
                options={[...new Set([...ratios, ...supportedRatios])].map(
                  (value) => ({
                    value,
                    label: value || t('Auto'),
                    disabled: Boolean(value && !supportedRatios.has(value)),
                  })
                )}
                value={ratio}
                onChange={setPreferredSize}
              />
              <ParameterOptions
                label={t('Resolution')}
                options={[
                  ...new Set([...resolutions, ...availableResolutions]),
                ].map((value) => ({
                  value,
                  label: value,
                  disabled: !availableResolutions.includes(value),
                }))}
                value={resolution}
                onChange={(value) => {
                  setPreferredResolution(value)
                  if (ratio || resolutionQualities.length) return
                  const matches = sizes.filter(
                    (item) => sizeResolution(item) === value
                  )
                  const next =
                    matches.find((item) => aspectRatio(item) === '1:1') ??
                    matches[0]
                  if (next) setPreferredSize(next)
                }}
              />
              <ParameterOptions
                label={t('Images')}
                options={Array.from({ length: 4 }, (_, i) => ({
                  value: String(i + 1),
                  label: t('{{number}} img', {
                    number: formatNumber(i + 1, locale),
                  }),
                  disabled: i >= maxImages,
                }))}
                value={String(count)}
                onChange={(value) => setPreferredCount(Number(value))}
              />
            </fieldset>
            <div className='studio-cover-field'>
              <span>{t('Reference images')}</span>
              <ReferenceInput
                media={refs}
                limit={model?.references ?? 0}
                onChange={setRefs}
                onUploadChange={setUploading}
                disabled={Boolean(pending)}
                tile
                dropAndPaste={active}
              />
              {model && !model.references && (
                <p>{t('This model does not support reference images.')}</p>
              )}
            </div>
            <div
              className='studio-cover-field studio-cover-model'
              role='group'
              aria-label={t('Model')}
            >
              <span>{t('Model')}</span>
              <StudioModelPicker
                choices={choices}
                value={model}
                disabled={busy}
                emptyMessage={t('No eligible image models')}
                onChange={(next) => setChoice(choiceKey(next))}
              />
            </div>
            <PriceNotice />
          </div>
          <div className='studio-cover-actions'>
            <Button
              type='button'
              variant='outline'
              disabled={!canOptimize}
              onClick={() => void optimize()}
              title={t(
                textModel
                  ? 'Optimize prompt (one paid text call)'
                  : 'No eligible text models'
              )}
            >
              <Sparkles />{' '}
              {pending === 'optimize'
                ? t('Generating…')
                : t('Optimize description')}
            </Button>
            <Button
              type='submit'
              className='studio-primary'
              disabled={!canSubmit}
              title={!model ? t('No eligible image models') : undefined}
            >
              <ImageIcon />{' '}
              {pending === 'generate' ? t('Generating…') : t('Generate cover')}
            </Button>
          </div>
        </form>
        <StudioGenerationHistory
          active={active}
          source='cover'
          kind='image'
          currentId={work?.id}
          pending={pending === 'generate'}
          hideHeading
          emptyIcon={ImageIcon}
          emptyMessage={t('No covers yet')}
          emptyDescription={t(
            'Add a main title and choose a style. Your generated covers will appear here.'
          )}
        >
          {work && (
            <article className='studio-generation-result'>
              <StudioResult work={work} />
            </article>
          )}
        </StudioGenerationHistory>
      </div>
    </section>
  )
}
