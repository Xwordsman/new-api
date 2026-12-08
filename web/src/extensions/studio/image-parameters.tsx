import { ChevronDown, PanelsTopLeft, SlidersHorizontal } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { Choice } from './api'
import { aspectRatio, sizeResolution } from './image-options'
import { AspectRatioOptions, ParameterOptions } from './parameter-options'

const commonRatios = [
  '',
  '1:1',
  '3:4',
  '4:3',
  '9:16',
  '16:9',
  '2:3',
  '3:2',
  '21:9',
]

export function ImageParameters({
  model,
  size,
  quality,
  count,
  setSize,
  setQuality,
  setCount,
  disabled,
  coverRequirements,
}: {
  model?: Choice
  size: string
  quality: string
  count: string
  setSize: (size: string) => void
  setQuality: (quality: string) => void
  setCount: (count: string) => void
  disabled: boolean
  coverRequirements?: ReactNode
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  // With no model, these are draft preferences; they are never sent to a provider.
  const sizes = model ? (model.sizes ?? []) : commonRatios.filter(Boolean)
  const qualities = model ? (model.qualities ?? []) : ['1k', '2k', '4k']
  const currentSize = sizes.includes(size) ? size : ''
  const currentQuality = qualities.includes(quality) ? quality : ''
  const ratio = aspectRatio(currentSize)
  const sizesByRatio = new Map<string, string[]>()
  for (const option of sizes) {
    const key = aspectRatio(option)
    const matches = sizesByRatio.get(key)
    if (matches) matches.push(option)
    else sizesByRatio.set(key, [option])
  }
  const ratios = [...new Set([...commonRatios, ...sizesByRatio.keys()])]
  const matchingSizes = sizesByRatio.get(ratio) ?? []
  const max = model ? Math.min(4, model.max_images || 1) : 4
  const currentCount = Math.min(Number(count), max)
  const resolutionQuality =
    qualities.length > 0 && qualities.every((value) => /^\d+k$/i.test(value))
  const resolution = resolutionQuality
    ? currentQuality.toUpperCase()
    : sizeResolution(currentSize)
  const resolutionSizes = ratio ? matchingSizes : sizes
  const squareSizes = sizesByRatio.get('1:1') ?? []
  const resolutionValues = [
    ...new Set([
      '1K',
      '2K',
      '4K',
      ...(resolutionQuality
        ? qualities.map((value) => value.toUpperCase())
        : []),
    ]),
  ]
  const sizesAtResolution =
    resolutionQuality || matchingSizes.some((option) => !sizeResolution(option))
      ? matchingSizes
      : matchingSizes.filter((option) => sizeResolution(option) === resolution)
  const summary = [
    coverRequirements && t('Cover'),
    ratio || t('Auto'),
    resolution || (!resolutionQuality && currentSize) || t('Default'),
    !resolutionQuality && currentQuality,
    t('{{number}} img', { number: formatNumber(currentCount, locale) }),
  ]
    .filter(Boolean)
    .join(' · ')
  const label = coverRequirements ? t('Cover settings') : t('Parameters')
  return (
    <Popover>
      <PopoverTrigger
        disabled={disabled}
        aria-label={`${label}: ${summary}`}
        render={
          <Button
            type='button'
            size='sm'
            variant='outline'
            className={
              coverRequirements ? undefined : 'studio-parameter-trigger'
            }
          />
        }
      >
        {coverRequirements ? <PanelsTopLeft /> : <SlidersHorizontal />}
        {summary}
        {coverRequirements && <ChevronDown className='size-3' />}
      </PopoverTrigger>
      <PopoverContent
        align='start'
        sideOffset={8}
        className='studio-picker studio-parameter-picker'
        aria-label={label}
      >
        <AspectRatioOptions
          label={t('Aspect ratio')}
          value={ratio}
          options={ratios.map((option) => ({
            value: option,
            label: option || t('Auto'),
            disabled: Boolean(option && !sizesByRatio.has(option)),
          }))}
          onChange={(option) => {
            if (option === ratio) return
            const next = sizesByRatio.get(option) ?? []
            setSize(
              (!resolutionQuality &&
                next.find((item) => sizeResolution(item) === resolution)) ||
                next[0] ||
                ''
            )
          }}
        />
        <ParameterOptions
          label={t('Resolution')}
          options={[
            ...(resolutionQuality ? [{ value: '', label: t('Default') }] : []),
            ...resolutionValues.map((value) => ({
              value,
              label: value,
              disabled: resolutionQuality
                ? !qualities.some((item) => item.toUpperCase() === value)
                : !resolutionSizes.some(
                    (item) => sizeResolution(item) === value
                  ),
            })),
          ]}
          value={resolution}
          onChange={(value) => {
            if (resolutionQuality) {
              setQuality(
                qualities.find((item) => item.toUpperCase() === value) ?? ''
              )
              return
            }
            if (resolution === value) return
            const matches = (item: string) => sizeResolution(item) === value
            const next =
              (!ratio && squareSizes.find(matches)) ||
              resolutionSizes.find(matches)
            if (next) setSize(next)
          }}
        />
        {sizesAtResolution.length > 1 && (
          <ParameterOptions
            label={t('Size')}
            options={sizesAtResolution.map((value) => ({
              value,
              label: value,
            }))}
            value={currentSize}
            onChange={setSize}
          />
        )}
        {!resolutionQuality && qualities.length > 0 && (
          <ParameterOptions
            label={t('Quality')}
            options={[
              { value: '', label: t('Default') },
              ...qualities.map((value) => ({
                value,
                label: value,
              })),
            ]}
            value={currentQuality}
            onChange={setQuality}
          />
        )}
        <ParameterOptions
          label={t('Images')}
          options={Array.from({ length: 4 }, (_, i) => ({
            value: String(i + 1),
            label: t('{{number}} img', { number: formatNumber(i + 1, locale) }),
            disabled: i >= max,
          }))}
          value={String(currentCount)}
          onChange={setCount}
        />
        {coverRequirements}
      </PopoverContent>
    </Popover>
  )
}
