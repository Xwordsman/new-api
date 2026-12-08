import { aspectRatio } from './image-options'

export const videoRatios = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']
export const videoResolutions = ['480P', '720P', '1080P']
export const defaultVideoSize = { ratio: '16:9', resolution: '720P', value: '' }
export type VideoSize = typeof defaultVideoSize

export function videoSize(size: string): VideoSize {
  const [width, height] = size.split('x').map(Number)
  if (!(width > 0 && height > 0)) {
    return { value: size, ratio: '', resolution: '' }
  }
  // Providers sometimes round standard ratios to aligned dimensions.
  const ratio =
    videoRatios.find((value) => {
      const [w, h] = value.split(':').map(Number)
      return Math.abs(width / height / (w / h) - 1) <= 0.04
    }) ?? aspectRatio(size)
  const edge = Math.min(width, height)
  const resolution =
    videoResolutions.find(
      (value) => Math.abs(Number.parseInt(value, 10) - edge) <= 16
    ) ?? size
  return { value: size, ratio, resolution }
}

export function resolveVideoSize(sizes: VideoSize[], preferred: VideoSize) {
  return (
    sizes.find((size) => size.value === preferred.value) ??
    sizes.find(
      ({ ratio, resolution }) =>
        ratio === preferred.ratio && resolution === preferred.resolution
    ) ??
    sizes.find(({ ratio }) => ratio === preferred.ratio) ??
    sizes.find(({ resolution }) => resolution === preferred.resolution) ??
    sizes[0]
  )
}
