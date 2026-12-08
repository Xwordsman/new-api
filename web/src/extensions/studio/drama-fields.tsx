import { Minus, Plus, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

import type { Catalog } from './api'
import {
  OptionPicker,
  ReferenceInput,
  StudioModelPicker,
  StudioResult,
} from './components'
import {
  dramaVideoSizes,
  estimateDrama,
  imageDimensions,
  selectedModel,
  stageKinds,
  stageModels,
} from './drama-run'
import {
  isHelperStage,
  mergeScriptAssets,
  newAsset,
  newShot,
  ratios,
  switchEpisode,
  type Drama,
  type Helper,
  type Stage,
} from './drama-state'
import { choiceKey, useStudioWork } from './hooks'
import { aspectRatio } from './image-options'
import { supportedVideoModes } from './video-modes'
import { videoResolutions, videoSize } from './video-options'

function Row({
  label,
  children,
  block,
}: {
  label: string
  children: ReactNode
  block?: boolean
}) {
  return (
    <div className='drama-row' data-block={block || undefined}>
      <span>{label}</span>
      {children}
    </div>
  )
}

export function DramaFields({
  id,
  data,
  catalog,
  update,
  busy,
  inspector = false,
  upload,
}: {
  id: Stage
  data: Drama
  catalog: Catalog
  update: (patch: Partial<Drama>) => void
  busy: boolean
  inspector?: boolean
  upload: (active: boolean) => void
}) {
  const { t } = useTranslation()
  const modelStage =
    id in stageKinds ? (id as keyof typeof stageKinds) : undefined
  const model = modelStage
    ? selectedModel(catalog, data, modelStage)
    : undefined
  const choices = modelStage ? stageModels(catalog, data, modelStage) : []
  const field = <K extends keyof Drama>(name: K, value: Drama[K]) => {
    if (name === 'episodes') {
      update({
        episodes: Number(value),
        ...switchEpisode(data, Math.min(data.episode, Number(value))),
      })
    } else if (name === 'episode') {
      update(switchEpisode(data, Number(value)))
    } else {
      update({ [name]: value })
    }
  }
  const input = (
    key: keyof Drama,
    label: string,
    max: number,
    block = false,
    placeholder = ''
  ) => {
    const props = {
      'aria-label': label,
      value: String(data[key]),
      maxLength: max,
      placeholder,
      onChange: (
        event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
      ) => field(key, event.target.value),
    }
    return (
      <Row label={label} block={block}>
        {block ? (
          <Textarea {...props} rows={key === 'idea' ? 5 : 2} />
        ) : (
          <Input {...props} />
        )}
      </Row>
    )
  }
  const options = (
    key: keyof Drama,
    label: string,
    values: readonly (
      | string
      | { value: string; label: string; disabled?: boolean }
    )[],
    onChange?: (value: string) => void
  ) => (
    <Row label={label}>
      <select
        aria-label={label}
        value={String(data[key])}
        onChange={(event) => {
          const value = event.target.value
          if (onChange) onChange(value)
          else field(key, key === 'videoSeconds' ? Number(value) : value)
        }}
      >
        {values.map((item) => {
          const option =
            typeof item === 'string' ? { value: item, label: item } : item
          return (
            <option
              key={option.value}
              value={option.value}
              disabled={option.disabled}
            >
              {option.label}
            </option>
          )
        })}
      </select>
    </Row>
  )
  const flag = (key: keyof Drama, label: string) => (
    <Row label={label}>
      <Switch
        aria-label={label}
        checked={Boolean(data[key])}
        onCheckedChange={(value) => field(key, value)}
      />
    </Row>
  )
  const step = (
    key: keyof Drama,
    label: string,
    min: number,
    max: number,
    increment = 1
  ) => {
    const n = Number(data[key])
    return (
      <Row label={label}>
        <div className='drama-stepper' role='group' aria-label={label}>
          <Button
            type='button'
            size='icon-xs'
            variant='ghost'
            aria-label={t('Decrease')}
            disabled={n <= min}
            onClick={() => field(key, Math.max(n - increment, min))}
          >
            <Minus />
          </Button>
          <output>{n}</output>
          <Button
            type='button'
            size='icon-xs'
            variant='ghost'
            aria-label={t('Increase')}
            disabled={n >= max}
            onClick={() => field(key, Math.min(n + increment, max))}
          >
            <Plus />
          </Button>
        </div>
      </Row>
    )
  }
  const slider = (
    key: keyof Drama,
    label: string,
    min: number,
    max: number
  ) => (
    <Row label={label}>
      <div className='drama-slider'>
        <input
          type='range'
          aria-label={label}
          min={min}
          max={max}
          step='0.1'
          value={Number(data[key])}
          onChange={(event) => field(key, Number(event.target.value))}
        />
        <output>{Number(data[key]).toFixed(1)}</output>
      </div>
    </Row>
  )
  const selectModel = modelStage && (
    <Row label={t(id === 'speech' ? 'Voiceover model' : 'Model')}>
      <div className='drama-model'>
        <StudioModelPicker
          choices={choices}
          value={model || undefined}
          emptyMessage={t('No eligible models')}
          disabled={busy}
          onChange={(entry) => {
            const patch: Partial<Drama> = {
              models: { ...data.models, [modelStage]: choiceKey(entry) },
            }
            if (id === 'assets' || id === 'images') {
              const sizeKey = id === 'assets' ? 'assetSize' : 'imageSize'
              const byRatio =
                data[id === 'assets' ? 'assetSizing' : 'imageSizing'] ===
                'ratio'
              if (
                entry.sizes?.length &&
                !imageDimensions(entry, data[sizeKey], byRatio)
              ) {
                patch[sizeKey] = byRatio
                  ? aspectRatio(entry.sizes[0])
                  : entry.sizes[0]
              }
            }
            if (id === 'videos') {
              Object.assign(patch, videoSettings(data, entry))
            }
            if (id === 'speech') patch.voice = entry.voices?.[0] ?? ''
            update(patch)
          }}
        />
        {id === 'speech' && data.models.speech && (
          <Button
            size='xs'
            variant='ghost'
            onClick={() => update({ models: { ...data.models, speech: '' } })}
          >
            {t('Skip voiceover')}
          </Button>
        )}
      </div>
    </Row>
  )

  let fields: ReactNode
  if (isHelperStage(id)) {
    const entry = data.helpers[id] ?? { prompt: '', refs: [] }
    const patch = (values: Partial<Helper>) =>
      field('helpers', { ...data.helpers, [id]: { ...entry, ...values } })
    let limit = 0
    if (id === 'upload') limit = 4
    if (
      id === 'video' &&
      model &&
      supportedVideoModes(model).includes('image')
    ) {
      limit = 1
    }
    if (id === 'image' || id === 'vision') {
      limit = Math.min(4, model?.references ?? 0)
    }
    fields = (
      <>
        {id !== 'upload' && (
          <Row label={t('Prompt')} block>
            <Textarea
              aria-label={t('Prompt')}
              value={entry.prompt}
              onChange={(event) => patch({ prompt: event.target.value })}
              maxLength={4000}
              rows={id === 'prompt' ? 5 : 3}
            />
          </Row>
        )}
        {limit > 0 && (
          <div className='py-2'>
            <ReferenceInput
              media={entry.refs}
              limit={limit}
              disabled={busy}
              onChange={(refs) => patch({ refs })}
              onUploadChange={upload}
            />
          </div>
        )}
        {model?.sizes?.length ? (
          <div className='py-1'>
            <OptionPicker
              label={t('Size')}
              options={model.sizes}
              value={
                model.sizes.includes(entry.size ?? '') ? (entry.size ?? '') : ''
              }
              onChange={(size) => patch({ size })}
            />
          </div>
        ) : null}
        {model?.seconds?.length ? (
          <div className='py-1'>
            <OptionPicker
              label={t('Duration (s)')}
              options={model.seconds}
              value={
                model.seconds.includes(entry.seconds ?? '')
                  ? (entry.seconds ?? '')
                  : ''
              }
              onChange={(seconds) => patch({ seconds })}
            />
          </div>
        ) : null}
      </>
    )
  }
  if (id === 'idea') {
    fields = (
      <>
        <Textarea
          aria-label={t('One-sentence story')}
          value={data.idea}
          onChange={(event) => field('idea', event.target.value)}
          rows={5}
          maxLength={4000}
          placeholder={t('Who is in your story and what happens to them?')}
        />
        <p className='drama-node-note text-end'>
          {t('Characters: {{number}}', { number: [...data.idea].length })}
        </p>
      </>
    )
  }
  if (id === 'script') {
    fields = (
      <>
        {input('synopsis', t('One sentence / synopsis'), 1000, true)}
        {step('episodes', t('Episodes'), 1, 10)}
        {step('episodeSeconds', t('Seconds per episode'), 10, 300, 5)}
        {input('style', t('Art style'), 160)}
        {input('genre', t('Genre'), 160)}
        {input('scriptNotes', t('Additional requirements'), 1200, true)}
        {slider('scriptTemperature', t('Creativity'), 0, 2)}
      </>
    )
  }
  if (id === 'shots') {
    fields = (
      <>
        {step('episode', t('Episode'), 1, data.episodes)}
        {step('shotCount', t('Shot count'), 1, 10)}
        {step('shotSeconds', t('Default shot duration'), 1, 60)}
        {options('shotRatio', t('Aspect ratio'), ratios)}
        {input('shotNotes', t('Additional requirements'), 1200, true)}
        {slider('shotTemperature', t('Creativity'), 0, 2)}
      </>
    )
  }
  if (id === 'assets' || id === 'images') {
    const sizeKey = id === 'assets' ? 'assetSize' : 'imageSize'
    const sizingKey = id === 'assets' ? 'assetSizing' : 'imageSizing'
    const sizes = model?.sizes?.length
      ? model.sizes
      : ['1024x1024', '1024x1536', '1536x1024']
    const imageRatios = [...new Set(sizes.map(aspectRatio))]
    const byRatio = data[sizingKey] === 'ratio'
    fields = (
      <>
        <Row label={t('Framing')}>
          <div className='drama-segment'>
            {(['size', 'ratio'] as const).map((mode) => (
              <Button
                key={mode}
                size='xs'
                variant='ghost'
                aria-pressed={data[sizingKey] === mode}
                onClick={() =>
                  update({
                    [sizingKey]: mode,
                    [sizeKey]:
                      mode === 'ratio'
                        ? aspectRatio(data[sizeKey]) || imageRatios[0]
                        : (sizes.find(
                            (size) => aspectRatio(size) === data[sizeKey]
                          ) ?? sizes[0]),
                  })
                }
              >
                {t(mode === 'size' ? 'By size' : 'By aspect ratio')}
              </Button>
            ))}
          </div>
        </Row>
        {options(sizeKey, t(byRatio ? 'Aspect ratio' : 'Size'), [
          ...new Set([data[sizeKey], ...(byRatio ? imageRatios : sizes)]),
        ])}
        {id === 'assets' ? (
          <>
            {flag(
              'mergeAssets',
              t('Merge characters and locations from script')
            )}
            {input(
              'characterPrefix',
              t('Character prompt prefix'),
              300,
              true,
              t(
                'Full-body front-view character reference, plain white background, no text'
              )
            )}
            {input(
              'locationPrefix',
              t('Location prompt prefix'),
              300,
              true,
              t('Location concept art, no people, no text')
            )}
            <DramaAssets
              data={data}
              catalog={catalog}
              update={update}
              expanded={inspector}
              upload={upload}
            />
          </>
        ) : (
          <>
            {input('imagePrefix', t('Style prefix'), 300, true)}
            {flag('imageRefs', t('Use character and location references'))}
            {data.imageRefs &&
              step('maxRefs', t('Maximum reference images'), 1, 4)}
          </>
        )}
      </>
    )
  }
  if (id === 'videos') {
    const sizes = dramaVideoSizes(model, data.videoMode).map(videoSize)
    const res = [
      ...new Set([
        ...videoResolutions,
        ...sizes.map((item) => item.resolution),
        data.videoResolution,
      ]),
    ].filter(Boolean)
    fields = (
      <>
        {options(
          'videoMode',
          t('Generation mode'),
          [
            { value: 'image', label: t('First-frame image to video') },
            { value: 'references', label: t('Multiple reference images') },
          ],
          (value) => {
            const videoMode = value as Drama['videoMode']
            const models = { ...data.models, videos: '' }
            const next = { ...data, videoMode, models }
            update({
              videoMode,
              models,
              ...videoSettings(next, selectedModel(catalog, next, 'videos')),
            })
          }
        )}
        {options(
          'videoRatio',
          t('Aspect ratio'),
          ratios.map((ratio) => ({
            value: ratio,
            label: ratio,
            disabled:
              sizes.length > 0 && !sizes.some((item) => item.ratio === ratio),
          })),
          (value) => {
            const videoRatio = value as Drama['videoRatio']
            update({
              videoRatio,
              ...videoSettings({ ...data, videoRatio }, model),
            })
          }
        )}
        {options(
          'videoResolution',
          t('Resolution'),
          res.map((value) => ({
            value,
            label: value,
            disabled:
              (data.videoMode === 'references' &&
                !['480P', '720P'].includes(value)) ||
              (sizes.length > 0 &&
                !sizes.some(
                  (item) =>
                    item.ratio === data.videoRatio && item.resolution === value
                )),
          }))
        )}
        {model && model.seconds?.length
          ? options('videoSeconds', t('Uniform duration (s)'), [
              { value: '0', label: t('Use storyboard duration') },
              ...[...new Set([String(data.videoSeconds), ...model.seconds])]
                .filter((value) => value !== '0')
                .map((value) => ({
                  value,
                  label: value,
                  disabled: !model.seconds?.includes(value),
                })),
            ])
          : step('videoSeconds', t('Uniform duration (s)'), 0, 60)}
        {input('videoNotes', t('Additional motion prompt'), 800, true)}
        {flag('videoRefs', t('Use character and location references'))}
      </>
    )
  }
  if (id === 'speech') {
    fields = (
      <>
        {model && model.voices?.length
          ? options(
              'voice',
              t('Default voice'),
              [...new Set([data.voice, ...model.voices])].filter(Boolean)
            )
          : input('voice', t('Default voice'), 100)}
        {slider('speed', t('Speech speed'), 0.3, 2)}
        {!data.models.speech && (
          <p className='drama-node-note'>{t('Voiceover skipped')}</p>
        )}
      </>
    )
  }
  if (id === 'film') {
    fields = (
      <>
        {options('subtitles', t('Subtitles'), [
          { value: 'burn', label: t('Burned-in subtitles') },
          { value: 'soft', label: t('Soft subtitles') },
          { value: 'none', label: t('No subtitles') },
        ])}
        {options('sound', t('Audio'), [
          { value: 'auto', label: t('Auto') },
          { value: 'original', label: t('Original audio only') },
          { value: 'mute', label: t('Mute') },
        ])}
        {options('filmRatio', t('Aspect ratio'), ratios)}
        {options('height', t('Height (px)'), [
          '720',
          '960',
          '1080',
          '1280',
          '1920',
        ])}
        {options(
          'fps',
          t('Frame rate'),
          ['24', '25', '30'].map((value) => ({ value, label: `${value} fps` }))
        )}
        {flag('skipMissing', t('Skip shots without video'))}
        <p className='drama-node-note'>
          {t('Video composition does not call a model')}
        </p>
      </>
    )
  }
  return (
    <fieldset
      className='drama-fields nodrag nopan nowheel'
      data-stage={id}
      disabled={busy}
    >
      {selectModel}
      {fields}
      {modelStage && (id !== 'speech' || model) && (
        <p className='drama-node-note drama-estimate'>
          {id === 'assets' && data.mergeAssets && !data.script
            ? t('Reference image count depends on the script')
            : t('Estimated calls: {{number}}', {
                number: estimateDrama(data, [id])[0].count,
              })}
        </p>
      )}
    </fieldset>
  )
}

function videoSettings(
  data: Drama,
  model: ReturnType<typeof selectedModel>
): Partial<Drama> {
  const sizes = dramaVideoSizes(model, data.videoMode).map(videoSize)
  const fallback =
    sizes.find(
      (size) =>
        size.ratio === data.videoRatio &&
        size.resolution === data.videoResolution
    ) ??
    sizes.find((size) => size.ratio === data.videoRatio) ??
    sizes[0]
  return {
    videoRatio:
      ratios.find((ratio) => ratio === fallback?.ratio) ?? data.videoRatio,
    videoResolution:
      fallback?.resolution ??
      (data.videoMode === 'references' && data.videoResolution === '1080P'
        ? '720P'
        : data.videoResolution),
    videoSeconds:
      data.videoSeconds &&
      model?.seconds?.length &&
      !model.seconds.includes(String(data.videoSeconds))
        ? Number(model.seconds[0])
        : data.videoSeconds,
  }
}

function DramaAssets({
  data,
  catalog,
  update,
  expanded,
  upload,
}: {
  data: Drama
  catalog: Catalog
  update: (patch: Partial<Drama>) => void
  expanded: boolean
  upload: (active: boolean) => void
}) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState('')
  const asset =
    data.assets.find((item) => item.id === selected) ?? data.assets[0]
  const voices = selectedModel(catalog, data, 'speech')?.voices ?? []
  const patch = (values: Partial<(typeof data.assets)[number]>) =>
    update({
      assets: data.assets.map((item) =>
        item.id === asset?.id ? { ...item, ...values } : item
      ),
    })
  return (
    <div className='drama-asset-list'>
      <div className='flex flex-wrap items-center gap-1.5'>
        <strong className='me-auto'>
          {t('Characters and locations')} ({data.assets.length})
        </strong>
        {(['character', 'location'] as const).map((type) => (
          <Button
            key={type}
            variant='outline'
            size='xs'
            disabled={data.assets.length >= 12}
            onClick={() => {
              const item = newAsset(type)
              update({ assets: [...data.assets, item] })
              setSelected(item.id)
            }}
          >
            <Plus />
            {t(type === 'character' ? 'Character' : 'Location')}
          </Button>
        ))}
      </div>
      {asset && (
        <>
          <div className='flex items-center gap-1.5'>
            <select
              className='min-w-0 flex-1'
              aria-label={t('Characters and locations')}
              value={asset.id}
              onChange={(event) => setSelected(event.target.value)}
            >
              {data.assets.map((item, index) => (
                <option key={item.id} value={item.id}>
                  {item.name ||
                    `${t(item.type === 'character' ? 'Character' : 'Location')} ${index + 1}`}
                </option>
              ))}
            </select>
            <Button
              size='icon-xs'
              variant='ghost'
              aria-label={t('Delete')}
              title={t('Delete')}
              onClick={() =>
                update({
                  assets: data.assets.filter((item) => item.id !== asset.id),
                  runs: Object.fromEntries(
                    Object.entries(data.runs).filter(
                      ([key]) => key !== `assets:${asset.id}`
                    )
                  ),
                })
              }
            >
              <Trash2 />
            </Button>
          </div>
          <Input
            aria-label={t('Name')}
            value={asset.name}
            maxLength={60}
            onChange={(event) => patch({ name: event.target.value })}
            placeholder={t('Name')}
          />
          <Textarea
            aria-label={t('Description')}
            value={asset.description}
            maxLength={650}
            onChange={(event) => patch({ description: event.target.value })}
            placeholder={t('Description')}
            rows={2}
          />
          {asset.type === 'character' &&
            (voices.length ? (
              <select
                aria-label={t('Voice')}
                value={asset.voice}
                onChange={(event) => patch({ voice: event.target.value })}
              >
                <option value=''>{t('Default voice')}</option>
                {voices.map((voice) => (
                  <option key={voice}>{voice}</option>
                ))}
              </select>
            ) : (
              <Input
                aria-label={t('Voice')}
                value={asset.voice}
                maxLength={100}
                placeholder={t('Voice')}
                onChange={(event) => patch({ voice: event.target.value })}
              />
            ))}
          {expanded && (
            <ReferenceInput
              key={asset.id}
              media={asset.refs}
              limit={1}
              onChange={(refs) => patch({ refs })}
              onUploadChange={upload}
            />
          )}
        </>
      )}
      <Button
        size='xs'
        variant='outline'
        disabled={!data.script}
        onClick={() => update({ assets: mergeScriptAssets(data) })}
      >
        {t('Import from script')}
      </Button>
    </div>
  )
}

export function DramaOutput({
  id,
  data,
  update,
}: {
  id: Stage
  data: Drama
  update: (patch: Partial<Drama>) => void
}) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState('')
  const asset =
    data.assets.find((item) => item.id === selected) ?? data.assets[0]
  const shot = data.shots.find((item) => item.id === selected) ?? data.shots[0]
  const item = id === 'assets' ? asset : shot
  const shotsNode = id === 'shots'
  if (isHelperStage(id)) {
    const workID = data.runs[id]?.id
    return (
      <div className='drama-result'>
        {workID ? (
          <DramaWork id={workID} />
        ) : (
          <p className='drama-node-note'>{t('No results yet')}</p>
        )}
      </div>
    )
  }
  const single = id === 'script' || id === 'film' || shotsNode
  const workID = data.runs[single ? id : `${id}:${item?.id}`]?.id
  return (
    <div className='drama-result'>
      {id === 'script' && (
        <Textarea
          rows={12}
          aria-label={t('Edit script')}
          maxLength={8500}
          value={data.script}
          onChange={(event) => update({ script: event.target.value })}
        />
      )}
      {!['idea', 'script', 'film'].includes(id) && (
        <div className='flex items-center gap-2'>
          <select
            className='min-w-0 flex-1'
            aria-label={t(
              id === 'assets' ? 'Characters and locations' : 'Storyboard'
            )}
            value={item?.id ?? ''}
            onChange={(event) => setSelected(event.target.value)}
          >
            {!item && <option value=''>{t('No results yet')}</option>}
            {id === 'assets'
              ? data.assets.map((entry, index) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name || index + 1}
                  </option>
                ))
              : data.shots.map((entry, index) => (
                  <option key={entry.id} value={entry.id}>
                    {t('Scene {{number}}', { number: index + 1 })}
                  </option>
                ))}
          </select>
          {shotsNode && (
            <Button
              size='xs'
              variant='outline'
              disabled={data.shots.length >= 10}
              onClick={() => {
                const next = newShot(data.shotSeconds)
                update({ shots: [...data.shots, next] })
                setSelected(next.id)
              }}
            >
              <Plus />
              {t('Add scene')}
            </Button>
          )}
          {shotsNode && shot && (
            <Button
              size='icon-xs'
              variant='ghost'
              aria-label={t('Delete scene')}
              onClick={() =>
                update({
                  shots: data.shots.filter((entry) => entry.id !== shot.id),
                  runs: Object.fromEntries(
                    Object.entries(data.runs).filter(
                      ([key]) => !key.endsWith(`:${shot.id}`)
                    )
                  ),
                })
              }
            >
              <Trash2 />
            </Button>
          )}
        </div>
      )}
      {shotsNode && shot && (
        <div className='drama-fields'>
          {(
            [
              ['image', 'Scene prompt', 850],
              ['motion', 'Motion prompt', 450],
              ['caption', 'Subtitle and voiceover', 360],
              ['speaker', 'Speaker', 60],
              ['location', 'Location', 60],
            ] as const
          ).map(([key, label, maxLength]) => (
            <Row key={key} label={t(label)} block>
              <Textarea
                aria-label={t(label)}
                rows={2}
                maxLength={maxLength}
                value={shot[key]}
                onChange={(event) =>
                  update({
                    shots: data.shots.map((entry) =>
                      entry.id === shot.id
                        ? { ...entry, [key]: event.target.value }
                        : entry
                    ),
                  })
                }
              />
            </Row>
          ))}
          <Row label={t('Characters')}>
            <Input
              aria-label={t('Characters')}
              key={shot.id}
              defaultValue={shot.characters.join(', ')}
              maxLength={245}
              onBlur={(event) =>
                update({
                  shots: data.shots.map((entry) =>
                    entry.id === shot.id
                      ? {
                          ...entry,
                          characters: event.target.value
                            .split(/[,，]/)
                            .map((name) => name.trim().slice(0, 60))
                            .filter(Boolean)
                            .slice(0, 4),
                        }
                      : entry
                  ),
                })
              }
            />
          </Row>
          <Row label={t('Duration (s)')}>
            <Input
              type='number'
              min={1}
              max={60}
              value={shot.seconds}
              aria-label={t('Duration (s)')}
              onChange={(event) =>
                update({
                  shots: data.shots.map((entry) =>
                    entry.id === shot.id
                      ? {
                          ...entry,
                          seconds: Math.max(
                            1,
                            Math.min(60, Math.trunc(Number(event.target.value)))
                          ),
                        }
                      : entry
                  ),
                })
              }
            />
          </Row>
        </div>
      )}
      {workID && id !== 'script' && !shotsNode && <DramaWork id={workID} />}
      {!workID && !['idea', 'script', 'shots'].includes(id) && (
        <p className='drama-node-note'>{t('No results yet')}</p>
      )}
    </div>
  )
}

function DramaWork({ id }: { id: string }) {
  const { t } = useTranslation()
  const work = useStudioWork(id)
  return work.data ? (
    <StudioResult work={work.data} />
  ) : (
    <p className='drama-node-note'>
      {t(work.isError ? 'Could not load works' : 'Loading…')}
    </p>
  )
}
