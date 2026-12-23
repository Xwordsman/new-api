import { z } from 'zod'

import { autoStrategies } from '@/lib/auto-strategy'

const draftSchema = z.object({
  enabled: z.boolean(),
  groups: z.array(z.string().trim().min(1)).max(1024),
  strategy: z.enum(autoStrategies),
  refresh_minutes: z.number().nullable(),
  window_hours: z.number().nullable(),
  attempts: z.number().nullable(),
  allow_fallback: z.boolean(),
  sticky: z.boolean(),
  log_routes: z.boolean(),
})

export const smartAutoLimits = {
  refresh_minutes: 60,
  window_hours: 168,
  attempts: 32,
} as const

export const defaultSmartAuto =
  '{"enabled":false,"groups":[],"strategy":"cost","refresh_minutes":5,"window_hours":24,"attempts":5,"allow_fallback":true,"sticky":true,"log_routes":true}'

export function parseSmartAuto(raw: string) {
  try {
    return draftSchema.safeParse(JSON.parse(raw)).data
  } catch {
    return undefined
  }
}

export function validSmartAuto(raw: string) {
  const draft = parseSmartAuto(raw)
  if (
    !draft ||
    (draft.enabled && !draft.groups.length) ||
    draft.groups.includes('auto') ||
    new Set(draft.groups).size !== draft.groups.length
  ) {
    return false
  }
  return Object.entries(smartAutoLimits).every(([key, max]) => {
    const value = draft[key as keyof typeof smartAutoLimits]
    return (
      value !== null && Number.isInteger(value) && value >= 1 && value <= max
    )
  })
}
