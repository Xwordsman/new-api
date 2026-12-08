import { SlidersHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import { AspectRatioOptions, ParameterOptions } from './parameter-options'
import {
  resolveVideoSize,
  videoRatios,
  videoResolutions,
  type VideoSize,
} from './video-options'

export function VideoParameters({
  sizes,
  size,
  onDefaultSize,
  ratioFromFrames,
  durations,
  seconds,
  count,
  onSize,
  onSeconds,
  onCount,
  disabled,
}: {
  sizes: VideoSize[]
  size?: VideoSize
  onDefaultSize?: () => void
  ratioFromFrames: boolean
  durations: string[]
  seconds: string
  count: number
  onSize: (value: VideoSize) => void
  onSeconds: (value: string) => void
  onCount: (value: number) => void
  disabled: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage ?? i18n.language)
  const forRatio =
    size && !ratioFromFrames
      ? sizes.filter((option) => option.ratio === size.ratio)
      : sizes
  const supportedRatios = [
    ...new Set([...videoRatios, ...sizes.map((option) => option.ratio)]),
  ]
  const supportedResolutions = [
    ...new Set([
      ...videoResolutions,
      ...forRatio.map((option) => option.resolution),
    ]),
  ]
  const matchingSizes = forRatio.filter(
    (option) => option.resolution === size?.resolution
  )
  const defaultLabel = t('Model default')
  const countLabel = (value: number) =>
    t('{{number}} video(s)', { number: formatNumber(value, locale) })
  const durationLabel = (value: string) =>
    value
      ? t('{{number}} s', { number: formatNumber(Number(value), locale) })
      : defaultLabel
  const summary = [
    !ratioFromFrames && size?.ratio,
    size?.resolution,
    durationLabel(seconds),
    countLabel(count),
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <Popover>
      <PopoverTrigger
        disabled={disabled}
        aria-label={`${t('Parameters')}: ${summary}`}
        render={
          <Button
            type='button'
            size='sm'
            variant='outline'
            className='studio-parameter-trigger'
          />
        }
      >
        <SlidersHorizontal /> {summary}
      </PopoverTrigger>
      <PopoverContent
        align='start'
        sideOffset={8}
        className='studio-picker studio-parameter-picker'
        aria-label={t('Parameters')}
      >
        {size || sizes.length > 0 ? (
          <>
            {!ratioFromFrames && (
              <AspectRatioOptions
                label={t('Aspect ratio')}
                options={supportedRatios.map((value) => ({
                  value,
                  label: value,
                  disabled:
                    sizes.length > 0 &&
                    !sizes.some((option) => option.ratio === value),
                }))}
                value={size?.ratio ?? ''}
                onChange={(ratio) => {
                  if (ratio === size?.ratio) return
                  const preferred = {
                    ratio,
                    resolution: size?.resolution ?? '',
                    value: '',
                  }
                  onSize(resolveVideoSize(sizes, preferred) ?? preferred)
                }}
              />
            )}
            <ParameterOptions
              label={t('Resolution')}
              options={[
                ...(onDefaultSize ? [{ value: '', label: defaultLabel }] : []),
                ...supportedResolutions.map((value) => ({
                  value,
                  label: value,
                  disabled:
                    sizes.length > 0 &&
                    !forRatio.some((option) => option.resolution === value),
                })),
              ]}
              value={size?.resolution ?? ''}
              onChange={(resolution) => {
                if (!resolution) {
                  onDefaultSize?.()
                  return
                }
                if (resolution === size?.resolution) return
                const preferred = {
                  ratio: size?.ratio ?? '',
                  resolution,
                  value: '',
                }
                onSize(resolveVideoSize(forRatio, preferred) ?? preferred)
              }}
            />
            {size && matchingSizes.length > 1 && (
              <ParameterOptions
                label={t('Size')}
                options={matchingSizes.map(({ value }) => ({
                  value,
                  label: value,
                }))}
                value={size.value}
                onChange={(value) => {
                  const next = matchingSizes.find(
                    (option) => option.value === value
                  )
                  if (next) onSize(next)
                }}
              />
            )}
          </>
        ) : (
          <div className='studio-parameter-field'>
            <span>
              {t('Aspect ratio')} · {t('Resolution')}
            </span>
            <p className='text-muted-foreground text-xs'>{defaultLabel}</p>
          </div>
        )}
        <ParameterOptions
          label={t('Quantity')}
          options={[1, 2].map((value) => ({
            value: String(value),
            label: countLabel(value),
          }))}
          value={String(count)}
          onChange={(value) => onCount(Number(value))}
        />
        {durations.length > 0 ? (
          <ParameterOptions
            label={t('Video duration')}
            options={['', ...durations].map((value) => ({
              value,
              label: durationLabel(value),
            }))}
            value={seconds}
            onChange={onSeconds}
          />
        ) : (
          <div className='studio-parameter-field'>
            <span>{t('Video duration')}</span>
            <p className='text-muted-foreground px-0.5 py-1 text-xs'>
              {t('Model default (duration cannot be set)')}
            </p>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
