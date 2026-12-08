import { Film } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { studio, type Catalog, type Media } from './api'
import {
  canvasModel,
  canvasModels,
  isScriptStage,
  nodeStage,
  type CanvasNodeData,
} from './canvas-state'
import {
  MediaPreview,
  OptionPicker,
  ReferenceInput,
  StudioModelPicker,
  StudioResult,
} from './components'
import { choiceKey, useStudioWork } from './hooks'

export function CanvasFields({
  data,
  catalog,
  change,
  busy,
  upload,
  linked,
}: {
  data: CanvasNodeData
  catalog: Catalog
  change: (patch: Partial<CanvasNodeData>) => void
  busy: boolean
  upload: (active: boolean) => void
  linked: boolean
}) {
  const { t } = useTranslation()
  const stage = nodeStage(data)
  const choices = canvasModels(catalog, data)
  const model = canvasModel(catalog, data)
  const refLimit = stage === 'upload' ? 4 : (model?.references ?? 0)
  let promptLabel = t('Prompt')
  if (stage === 'vision') promptLabel = t('Additional requirements')
  if (stage === 'rewrite' && data.stage) promptLabel = t('Remix instructions')
  if (linked && (stage === 'image' || stage === 'video')) {
    promptLabel = t('Additional prompt')
  }
  const details = {
    brief: t('Brief'),
    standard: t('Standard'),
    detailed: t('Detailed'),
  }
  const params = [
    ['size', t('Size'), model?.sizes],
    ['quality', t('Quality'), model?.qualities],
    ['seconds', t('Duration (s)'), model?.seconds],
    ['voice', t('Voice'), model?.voices],
  ] as const
  return (
    <div className='drama-fields canvas-fields nodrag nopan nowheel'>
      {stage !== 'upload' && stage !== 'prompt' && !isScriptStage(stage) && (
        <>
          <div className='drama-row'>
            <span>{t('Model')}</span>
            <div className='drama-model'>
              <StudioModelPicker
                choices={choices}
                value={model}
                disabled={busy}
                onChange={(entry) =>
                  change({
                    choice: choiceKey(entry),
                    size: '',
                    seconds: '',
                    quality: '',
                    voice: '',
                    count: 1,
                  })
                }
              />
            </div>
          </div>
          {params.map(([key, label, options]) =>
            options?.length ? (
              <OptionPicker
                key={key}
                label={label}
                value={data[key] || (key === 'voice' ? options[0] : '')}
                options={options}
                optional={key !== 'voice'}
                disabled={busy}
                onChange={(value) => change({ [key]: value })}
              />
            ) : null
          )}
        </>
      )}
      {stage === 'vision' && data.stage && (
        <div className='drama-row'>
          <span>{t('Detail')}</span>
          <div className='drama-segment'>
            {(['brief', 'standard', 'detailed'] as const).map((detail) => (
              <Button
                key={detail}
                size='xs'
                variant='ghost'
                aria-pressed={(data.detail ?? 'standard') === detail}
                disabled={busy}
                onClick={() => change({ detail })}
              >
                {details[detail]}
              </Button>
            ))}
          </div>
        </div>
      )}
      {stage === 'rewrite' && data.stage && (
        <>
          <OptionPicker
            label={t('Prompt variants')}
            value={String(data.variants ?? 4)}
            options={['1', '2', '3', '4', '5', '6', '7', '8']}
            optional={false}
            disabled={busy}
            onChange={(value) => change({ variants: Number(value) })}
          />
          <label className='drama-row'>
            <span>{t('Field strategy')}</span>
            <select
              value={data.fields ?? 'preserve'}
              disabled={busy}
              onChange={(event) =>
                change({
                  fields:
                    event.target.value === 'rewrite' ? 'rewrite' : 'preserve',
                })
              }
            >
              <option value='preserve'>{t('Preserve key details')}</option>
              <option value='rewrite'>{t('Allow style changes')}</option>
            </select>
          </label>
          <label className='drama-row'>
            <span>{t('Safe mode')}</span>
            <Switch
              checked={data.safe !== false}
              disabled={busy}
              onCheckedChange={(safe) => change({ safe })}
            />
          </label>
        </>
      )}
      {stage === 'image' && (
        <OptionPicker
          label={t('Images per prompt')}
          value={String(data.count ?? 1)}
          options={Array.from(
            { length: Math.min(4, model?.max_images ?? 1) },
            (_, index) => String(index + 1)
          )}
          optional={false}
          disabled={busy || !model}
          onChange={(value) => change({ count: Number(value) })}
        />
      )}
      {refLimit > 0 && (
        <ReferenceInput
          media={data.refs}
          limit={refLimit}
          disabled={busy}
          onChange={(refs) => change({ refs })}
          onUploadChange={upload}
          tile={stage === 'upload'}
          dropAndPaste
        />
      )}
      {(stage === 'upload' || (stage === 'vision' && refLimit > 0)) &&
        catalog.compose && (
          <label className='canvas-frame-upload'>
            <Film /> {t('Extract video frames')}
            <input
              type='file'
              accept='video/mp4,video/webm'
              aria-label={t('Extract video frames')}
              disabled={busy}
              onChange={async (event) => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                if (!file) return
                upload(true)
                try {
                  const frames = await studio.videoFrames(file)
                  const refs =
                    frames.length <= refLimit
                      ? frames
                      : [...frames.slice(0, refLimit - 1), ...frames.slice(-1)]
                  change({ refs })
                  await Promise.allSettled(
                    frames
                      .filter((frame) => !refs.includes(frame))
                      .map(({ id }) => studio.removeUpload(id))
                  )
                } catch (error) {
                  toast.error(
                    getServerErrorMessage(
                      error,
                      t('Could not extract video frames')
                    )
                  )
                } finally {
                  upload(false)
                }
              }}
            />
          </label>
        )}
      {(stage === 'image' || stage === 'video') && linked && (
        <>
          <p className='drama-node-note'>
            {t('Uses connected prompts when available')}
          </p>
          <label className='drama-row'>
            <span>{t('Use connected reference images')}</span>
            <Switch
              checked={data.useRefs !== false}
              disabled={busy}
              onCheckedChange={(useRefs) => change({ useRefs })}
            />
          </label>
        </>
      )}
      {stage !== 'upload' && (
        <label className='drama-row' data-block>
          <span>{promptLabel}</span>
          <Textarea
            value={data.prompt}
            maxLength={Math.max(4000, data.prompt.length)}
            rows={stage === 'prompt' ? 4 : 2}
            disabled={busy}
            onChange={(event) => change({ prompt: event.target.value })}
          />
        </label>
      )}
    </div>
  )
}

export function CanvasResults({
  ids,
  refs = [],
  trace = false,
}: {
  ids: string[]
  refs?: Media[]
  trace?: boolean
}) {
  const { t } = useTranslation()
  const [index, setIndex] = useState(0)
  const id = ids[Math.min(index, ids.length - 1)] ?? ''
  const work = useStudioWork(id)
  return (
    <div className='drama-result'>
      {ids.length > 1 && (
        <select
          aria-label={t('Results')}
          value={id}
          onChange={(event) => setIndex(ids.indexOf(event.target.value))}
        >
          {ids.map((id, i) => (
            <option key={id} value={id}>
              {t('Result {{number}}', { number: i + 1 })}
            </option>
          ))}
        </select>
      )}
      {work.data &&
        (trace ? (
          <div className='drama-prompt'>
            <div className='flex justify-end'>
              <CopyButton value={work.data.prompt} />
            </div>
            <pre>{work.data.prompt}</pre>
          </div>
        ) : (
          <StudioResult work={work.data} />
        ))}
      {work.isError && (
        <Button size='sm' variant='outline' onClick={() => void work.refetch()}>
          {t('Retry')}
        </Button>
      )}
      {id && work.isPending && (
        <p className='drama-trace-empty'>{t('Loading…')}</p>
      )}
      {!id && !refs.length && (
        <p className='drama-trace-empty'>{t('No results yet')}</p>
      )}
      {!trace && refs.length > 0 && (
        <div className='grid grid-cols-2 gap-2'>
          {refs.map((media) => (
            <MediaPreview key={media.id} media={media} compact />
          ))}
        </div>
      )}
    </div>
  )
}
