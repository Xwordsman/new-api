function reduceRatio(width: number, height: number) {
  let a = width
  let b = height
  while (b) [a, b] = [b, a % b]
  return [width / a, height / a] as const
}

export function aspectRatio(size: string) {
  const [width, height] = size.toLowerCase().split('x').map(Number)
  if (!width || !height) return size
  const ratio = reduceRatio(width, height).join(':')
  return ratio === '7:3' ? '21:9' : ratio
}

// Keep sizes outside the standard tiers available as explicit dimensions.
export function sizeResolution(size: string) {
  const [width, height] = size.toLowerCase().split('x').map(Number)
  if (!width || !height) return ''
  const edge = Math.max(width, height)
  const ratioEdge = Math.max(...reduceRatio(width, height))
  // Ratios like 2:3 and 21:9 need the tier edge rounded down to preserve the ratio.
  const matchesTier = (tier: number) =>
    edge === tier || (ratioEdge <= 16 && edge === tier - (tier % ratioEdge))
  if (matchesTier(1024)) return '1K'
  if (matchesTier(2048)) return '2K'
  if (matchesTier(3840) || matchesTier(4096)) return '4K'
  return ''
}
