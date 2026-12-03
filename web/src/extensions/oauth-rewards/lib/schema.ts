import { z } from 'zod'

export const rewardSettingSchema = z.object({
  enabled: z.boolean(),
  amount_usd: z
    .string()
    .trim()
    .regex(
      /^(0|[1-9][0-9]{0,4})(\.[0-9]{1,6})?$/,
      'Enter a USD amount from 0 to 10,000 with up to six decimal places'
    )
    .refine(
      (value) => Number(value) <= 10000,
      'Enter a USD amount from 0 to 10,000 with up to six decimal places'
    ),
})
export type RewardSettingValues = z.infer<typeof rewardSettingSchema>

export const rewardReviewSchema = z.object({
  reason: z
    .string()
    .trim()
    .refine(
      (value) => [...value].length >= 3,
      'Enter at least three characters'
    )
    .refine(
      (value) => new TextEncoder().encode(value).length <= 500,
      'Enter a reason of at most 500 bytes.'
    ),
})

export const rewardFiltersSchema = z.object({
  provider_key: z.string(),
  state: z.string(),
  user_id: z
    .string()
    .trim()
    .regex(/^([1-9][0-9]*)?$/, 'Enter a valid user ID')
    .refine(
      (value) => !value || Number.isSafeInteger(Number(value)),
      'Enter a valid user ID'
    ),
})
