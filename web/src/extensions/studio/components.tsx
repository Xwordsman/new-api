import { Link } from '@tanstack/react-router'
import { Download, ImageIcon, Paperclip, Plus, X } from 'lucide-react'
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
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { ModelGroupSelector } from '@/components/model-group-selector'
import { Button } from '@/components/ui/button'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { studio, type Choice, type Media, type Work } from './api'
import { useStudioMediaURL, useStudioWork } from './hooks'

export function StudioModelPicker({
  choices,
  value,
  onChange,
  disabled,
  emptyMessage,
}: {
  choices: Choice[]
  value?: Choice
  onChange: (value: Choice) => void
  disabled?: boolean
  emptyMessage?: string
}) {
  const { t } = useTranslation()
  if (choices.length === 0 && !emptyMessage) {
    return (
      <span className='text-muted-foreground text-sm'>
        {t('No eligible models')}
      </span>
    )
  }
  const group = value?.group ?? choices[0]?.group ?? ''
  const groups = [
    ...new Map(
      choices.map((c) => [c.group, { value: c.group, label: c.group_label }])
    ).values(),
  ]
  const models = choices
    .filter((c) => c.group === group)
    .map((c) => ({ value: c.model, label: c.model }))
  return (
    <ModelGroupSelector
      selectedGroup={group}
      selectedModel={value?.model ?? ''}
      groups={groups}
      models={models}
      disabled={disabled}
      emptyMessage={emptyMessage}
      onGroupChange={(group) => {
        const next =
          choices.find((c) => c.group === group && c.model === value?.model) ??
          choices.find((c) => c.group === group)
        if (next) onChange(next)
      }}
      onModelChange={(model) => {
        const next = choices.find((c) => c.group === group && c.model === model)
        if (next) onChange(next)
      }}
    />
  )
}

export function PriceNotice({ calls = 1 }: { calls?: number }) {
  const { t } = useTranslation()
  return (
    <p className='text-muted-foreground text-xs'>
      {t(
        'Your site balance pays for {{count}} model call(s) at the selected model and group rates.',
        { count: calls }
      )}{' '}
      <Link
        to='/pricing'
        target='_blank'
        rel='noopener'
        className='text-primary underline underline-offset-2'
      >
        {t('Model pricing')}
      </Link>
    </p>
  )
}

export function OptionPicker({
  label,
  value,
  options,
  onChange,
  disabled,
  optional = true,
}: {
  label: string
  value: string
  options: string[]
  onChange: (value: string) => void
  disabled?: boolean
  optional?: boolean
}) {
  const { t } = useTranslation()
  return (
    <label className='text-muted-foreground flex items-center gap-2 text-xs'>
      {label}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className='bg-background text-foreground h-8 max-w-44 rounded-full border px-2.5'
      >
        {optional && <option value=''>{t('Default')}</option>}
        {options.map((option) => (
          <option value={option} key={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  )
}

export function ReferenceInput({
  media,
  limit,
  disabled,
  onChange,
  onUploadChange,
  tile = false,
  customPicker,
  pickerLabel,
  slotLabel,
  dropAndPaste = false,
}: {
  media: Media[]
  limit: number
  disabled?: boolean
  onChange: (media: Media[]) => void
  onUploadChange?: (uploading: boolean) => void
  tile?: boolean
  customPicker?: React.ReactNode
  pickerLabel?: string
  slotLabel?: string
  dropAndPaste?: boolean
}) {
  const { t } = useTranslation()
  const [uploading, setUploading] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const uploadInProgress = useRef(false)
  const canUpload = !disabled && !uploading && media.length < limit
  const acceptedTypes = ['image/png', 'image/jpeg', 'image/webp']

  async function upload(files: File[]) {
    if (!canUpload || uploadInProgress.current || !files.length) return
    const next = [...media]
    uploadInProgress.current = true
    setUploading(true)
    onUploadChange?.(true)
    try {
      for (const file of files.slice(0, limit - media.length)) {
        if (file.size > 4 * 1024 * 1024) {
          throw new Error(t('Reference images must be 4 MB or smaller'))
        }
        next.push(await studio.upload(file))
      }
    } catch (error) {
      toast.error(getServerErrorMessage(error, t('Could not save image')))
    } finally {
      if (next.length > media.length) onChange(next)
      uploadInProgress.current = false
      setUploading(false)
      onUploadChange?.(false)
    }
  }

  const pasteImages = useEffectEvent((event: ClipboardEvent) => {
    const target = event.target
    if (
      !canUpload ||
      event.defaultPrevented ||
      (target !== document.body &&
        !(
          target instanceof Node &&
          container.current?.closest('form')?.contains(target)
        )) ||
      event.clipboardData?.getData('text/plain')
    ) {
      return
    }
    const files = [...(event.clipboardData?.files ?? [])].filter((file) =>
      acceptedTypes.includes(file.type)
    )
    if (!files.length) return
    event.preventDefault()
    void upload(files)
  })
  useEffect(() => {
    if (!dropAndPaste) return
    function onPaste(event: ClipboardEvent) {
      pasteImages(event)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [dropAndPaste])

  let wrapperClass = 'flex flex-wrap items-center gap-2'
  let pickerClass =
    'inline-flex h-8 items-center gap-2 rounded-full border px-3 text-xs'
  let picker = (
    <>
      <Paperclip className='size-4' /> {t('Reference images')}
    </>
  )
  if (slotLabel) {
    wrapperClass = 'studio-video-frame'
    pickerClass = 'studio-upload-tile'
    picker = (
      <>
        <Plus className='size-4' />
        <span>{slotLabel}</span>
      </>
    )
  } else if (tile) {
    wrapperClass = dropAndPaste
      ? 'studio-cover-upload flex flex-wrap items-center gap-2'
      : 'flex max-w-[50%] flex-wrap items-start gap-1.5 self-start'
    pickerClass = 'studio-upload-tile'
    picker = <Plus className='size-5' />
  } else if (pickerLabel) {
    wrapperClass = 'studio-labeled-reference'
  } else if (customPicker) {
    wrapperClass = 'studio-custom-template'
    pickerClass = 'studio-custom-template-picker'
  }
  return (
    <div
      ref={container}
      className={wrapperClass}
      onDragOver={
        dropAndPaste
          ? (event) => {
              if (event.dataTransfer.types.includes('Files')) {
                event.preventDefault()
                event.dataTransfer.dropEffect = canUpload ? 'copy' : 'none'
              }
            }
          : undefined
      }
      onDrop={
        dropAndPaste
          ? (event) => {
              if (!event.dataTransfer.files.length) return
              event.preventDefault()
              void upload(
                [...event.dataTransfer.files].filter((file) =>
                  acceptedTypes.includes(file.type)
                )
              )
            }
          : undefined
      }
    >
      {media.map((item) => (
        <div
          key={item.id}
          className='studio-reference-preview bg-muted relative size-16 overflow-hidden rounded-lg border'
        >
          <MediaPreview media={item} compact />
          <Button
            type='button'
            size='icon'
            variant='secondary'
            disabled={disabled || uploading}
            className='absolute end-0 top-0 size-6'
            aria-label={
              slotLabel
                ? t('Remove {{name}}', { name: slotLabel })
                : t('Remove reference image')
            }
            onClick={() =>
              onChange(media.filter((entry) => entry.id !== item.id))
            }
          >
            <X />
          </Button>
        </div>
      ))}
      {(limit > media.length || (dropAndPaste && !media.length)) && (
        <label
          title={slotLabel ?? pickerLabel ?? t('Reference images')}
          className={`${pickerClass} relative cursor-pointer has-focus-visible:ring-2`}
        >
          {slotLabel ? picker : (customPicker ?? picker)}
          <input
            type='file'
            multiple={limit > 1}
            accept={acceptedTypes.join(',')}
            aria-label={slotLabel ?? pickerLabel ?? t('Reference images')}
            disabled={!canUpload}
            className='absolute inset-0 size-full cursor-pointer opacity-0'
            onChange={(event) => {
              const files = [...(event.currentTarget.files ?? [])]
              event.currentTarget.value = ''
              void upload(files)
            }}
          />
        </label>
      )}
      {customPicker && limit <= media.length && (
        <div className={`${pickerClass} opacity-60`} aria-disabled='true'>
          {customPicker}
        </div>
      )}
      {uploading && (
        <span role='status' className='text-muted-foreground text-xs'>
          {t('Uploading…')}
        </span>
      )}
      {slotLabel && media.length > 0 && <small>{slotLabel}</small>}
    </div>
  )
}

export function MediaPreview({
  media,
  compact = false,
}: {
  media: Media
  compact?: boolean
}) {
  const { t } = useTranslation()
  const loaded = useStudioMediaURL(media.id)
  const url = loaded?.url
  if (!url) {
    return (
      <div
        role='status'
        className='text-muted-foreground flex min-h-16 items-center justify-center gap-2 p-2 text-xs'
      >
        <ImageIcon className='size-4' />
        {!compact && t(loaded ? 'Media not found' : 'Loading…')}
      </div>
    )
  }
  const extension = media.mime.split('/')[1]?.replace('mpeg', 'mp3') ?? 'bin'
  let preview = (
    <img
      src={url}
      alt={t('Studio image')}
      className={
        compact
          ? 'size-full object-cover'
          : 'max-h-[32rem] w-full object-contain'
      }
    />
  )
  if (media.mime.startsWith('video/')) {
    preview = (
      <video
        controls
        preload='metadata'
        src={url}
        className='max-h-[32rem] w-full'
      />
    )
  }
  if (media.mime.startsWith('audio/')) {
    preview = <audio controls preload='metadata' src={url} className='w-full' />
  }
  return (
    <div
      className={
        compact
          ? 'size-full'
          : 'bg-muted relative overflow-hidden rounded-xl border'
      }
    >
      {preview}
      {!compact && (
        <a
          href={url}
          download={`${media.id}.${extension}`}
          className='bg-background text-foreground absolute end-2 top-2 rounded-md border p-2'
          aria-label={t('Download')}
        >
          <Download className='size-4' />
        </a>
      )}
    </div>
  )
}

const workStatus = {
  running: 'Generating…',
  queued: 'Waiting for video',
  archiving: 'Saving video…',
  completed: 'Completed',
  failed: 'Generation failed',
  unavailable: 'The model responded, but the result could not be saved',
} as const

export function StudioResult({ work }: { work: Work }) {
  const { t } = useTranslation()
  const current = useStudioWork(work.id, work)
  const result = current.data ?? work
  return (
    <div className='space-y-3' aria-live='polite'>
      <div className='text-muted-foreground flex flex-wrap items-center gap-2 text-xs'>
        <span>{t(workStatus[result.status])}</span>
        {result.model && (
          <span className='bg-muted rounded-full px-2 py-1'>
            {result.model} · {result.group}
          </span>
        )}
        {current.isError && (
          <Button
            size='sm'
            variant='outline'
            onClick={() => void current.refetch()}
          >
            {t('Retry')}
          </Button>
        )}
      </div>
      {result.text && (
        <div className='bg-card relative rounded-xl border p-4 pe-12'>
          <p className='text-sm break-words whitespace-pre-wrap'>
            {result.text}
          </p>
          <CopyButton className='absolute end-2 top-2' value={result.text} />
        </div>
      )}
      {Boolean(result.media?.length) && (
        <div
          className={
            (result.media?.length ?? 0) > 1 ? 'grid gap-3 sm:grid-cols-2' : ''
          }
        >
          {result.media?.map((media) => (
            <MediaPreview key={media.id} media={media} />
          ))}
        </div>
      )}
    </div>
  )
}
