import {
  Download,
  Film,
  ImagePlus,
  Maximize2,
  ScrollText,
  Trash2,
  WandSparkles,
  X,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

import type { Media, Work } from './api'
import { useStudioMediaURL } from './hooks'

export type StillImageActions = {
  reference: (media: Media) => void
  video: (media: Media) => void
}

export function StudioWorkMedia({
  work,
  media,
  library = false,
  imageActions,
  onRemix,
  onDelete,
}: {
  work: Work
  media: Media
  library?: boolean
  imageActions: StillImageActions
  onRemix?: () => void
  onDelete?: () => void
}) {
  const { t } = useTranslation()
  const loaded = useStudioMediaURL(media.id)
  const url = loaded?.url
  const image = media.mime.startsWith('image/')
  const video = media.mime.startsWith('video/')
  const extension = media.mime.split('/')[1]?.replace('mpeg', 'mp3') || 'bin'
  const detailTitle = t(image ? 'Image details' : 'Work details')
  const previewTitle = t(image ? 'Enlarge image' : 'View details')
  const downloadName = `${media.id}.${extension}`
  return (
    <div className='studio-work-media' data-library={library || undefined}>
      {url ? (
        <Dialog>
          <DialogTrigger
            render={
              <Button
                variant='ghost'
                className='studio-work-media-preview'
                aria-label={previewTitle}
              />
            }
          >
            {image && <img src={url} alt={t('Studio image')} />}
            {video && (
              <video
                src={url}
                preload='metadata'
                muted
                playsInline
                aria-hidden='true'
              />
            )}
            {!image && !video && detailTitle}
          </DialogTrigger>
          <div className='studio-work-media-actions'>
            <Tooltip>
              <TooltipTrigger
                render={
                  <a
                    href={url}
                    download={downloadName}
                    className={buttonVariants({
                      variant: 'ghost',
                      size: 'icon-sm',
                    })}
                    aria-label={t('Download')}
                  />
                }
              >
                <Download />
              </TooltipTrigger>
              <TooltipContent>{t('Download')}</TooltipContent>
            </Tooltip>
            {onRemix && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant='ghost'
                      size='icon-sm'
                      aria-label={t('Remix')}
                      onClick={onRemix}
                    />
                  }
                >
                  <WandSparkles />
                </TooltipTrigger>
                <TooltipContent>{t('Remix')}</TooltipContent>
              </Tooltip>
            )}
            {!library && (
              <DialogTrigger
                render={
                  <Button
                    variant='ghost'
                    size='icon-sm'
                    aria-label={t('View details')}
                    title={t('View details')}
                  />
                }
              >
                <Maximize2 />
              </DialogTrigger>
            )}
            {image && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant='ghost'
                      size='icon-sm'
                      aria-label={t('Use as reference image')}
                      onClick={() => imageActions.reference(media)}
                    />
                  }
                >
                  <ImagePlus />
                </TooltipTrigger>
                <TooltipContent>{t('Use as reference image')}</TooltipContent>
              </Tooltip>
            )}
            {image && library && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant='ghost'
                      size='icon-sm'
                      aria-label={t('Image to video')}
                      onClick={() => imageActions.video(media)}
                    />
                  }
                >
                  <Film />
                </TooltipTrigger>
                <TooltipContent>{t('Image to video')}</TooltipContent>
              </Tooltip>
            )}
            {library ? (
              <DialogTrigger
                render={
                  <Button
                    variant='ghost'
                    size='icon-sm'
                    aria-label={t('View details')}
                    title={t('View details')}
                  />
                }
              >
                <ScrollText />
              </DialogTrigger>
            ) : (
              <CopyButton
                value={work.prompt}
                tooltip={t('Copy prompt')}
                size='icon'
                className='size-8'
                onCopy={(success) => {
                  if (success) toast.success(t('Copied!'))
                }}
              />
            )}
          </div>
          <DialogContent
            className='studio-work-detail'
            overlayClassName='studio-work-detail-overlay'
            showCloseButton={false}
          >
            <div className='studio-work-detail-media'>
              {image && <img src={url} alt={t('Studio image')} />}
              {video && <video src={url} controls playsInline />}
              {!image && !video && <audio src={url} controls />}
            </div>
            <aside className='studio-work-detail-panel'>
              <div className='studio-work-detail-heading'>
                <DialogTitle>{detailTitle}</DialogTitle>
                <DialogClose
                  render={
                    <Button
                      variant='ghost'
                      size='icon-sm'
                      aria-label={t('Close')}
                    />
                  }
                >
                  <X />
                </DialogClose>
              </div>
              <div className='studio-work-detail-body'>
                <div className='flex items-center justify-between gap-2'>
                  <h3 className='text-sm font-semibold'>{t('Prompt')}</h3>
                  {work.prompt && (
                    <CopyButton
                      value={work.prompt}
                      tooltip={t('Copy prompt')}
                      onCopy={(success) => {
                        if (success) toast.success(t('Copied!'))
                      }}
                    />
                  )}
                </div>
                {work.prompt && <p>{work.prompt}</p>}
              </div>
              {onDelete && (
                <DialogClose
                  render={
                    <Button
                      variant='ghost'
                      className='text-destructive self-end'
                      onClick={onDelete}
                    />
                  }
                >
                  <Trash2 /> {t('Delete work')}
                </DialogClose>
              )}
            </aside>
          </DialogContent>
        </Dialog>
      ) : (
        <div
          role='status'
          className='text-muted-foreground grid size-full place-items-center p-2 text-xs'
        >
          {t(loaded ? 'Media not found' : 'Loading…')}
        </div>
      )}
    </div>
  )
}
