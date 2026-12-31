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
import { z } from 'zod'

const publicRatioError = 'Must be greater than or equal to 0'
const publicRatio = z
  .number({ error: publicRatioError })
  .min(0, publicRatioError)
const dailyTime = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm for daily times.')

export const promotionSchema = z
  .object({
    enabled: z.boolean(),
    ratio: publicRatio.optional(),
    daily_periods: z
      .array(z.object({ start: dailyTime, end: dailyTime, ratio: publicRatio }))
      .max(48, 'Use no more than 48 daily periods.')
      .optional(),
    label: z.string().trim().max(80, 'Invalid group pricing settings'),
    starts_at: z.number().int().min(0).max(253402300799),
    ends_at: z.number().int().min(0).max(253402300799),
    daily_start: z
      .string()
      .regex(/^$|^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm for daily times.'),
    daily_end: z
      .string()
      .regex(/^$|^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm for daily times.'),
    timezone: z
      .string()
      .trim()
      .refine((value) => {
        if (!value) return true
        try {
          new Intl.DateTimeFormat('en', { timeZone: value })
          return true
        } catch {
          return false
        }
      }, 'Enter a valid IANA time zone.'),
  })
  .superRefine((rule, context) => {
    const periods = rule.daily_periods ?? []
    if (!periods.length && rule.ratio === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['ratio'],
        message: publicRatioError,
      })
    }
    if (periods.length && (rule.daily_start || rule.daily_end)) {
      context.addIssue({
        code: 'custom',
        path: ['daily_periods'],
        message: 'Invalid group pricing settings',
      })
    }
    const occupied = new Set<number>()
    for (const [index, period] of periods.entries()) {
      if (
        !dailyTime.safeParse(period.start).success ||
        !dailyTime.safeParse(period.end).success
      ) {
        continue
      }
      if (period.start === period.end) {
        context.addIssue({
          code: 'custom',
          path: ['daily_periods', index, 'end'],
          message:
            'Enter both daily times and use different start and end times.',
        })
        continue
      }
      const [startHour, startMinute] = period.start.split(':').map(Number)
      const [endHour, endMinute] = period.end.split(':').map(Number)
      const start = startHour * 60 + startMinute
      let end = endHour * 60 + endMinute
      if (end < start) end += 1440
      let overlaps = false
      for (let minute = start; minute < end; minute++) {
        if (occupied.has(minute % 1440)) overlaps = true
        occupied.add(minute % 1440)
      }
      if (overlaps) {
        context.addIssue({
          code: 'custom',
          path: ['daily_periods', index, 'start'],
          message:
            'Daily periods must not overlap, including overnight periods.',
        })
      }
    }
    if (rule.ends_at > 0 && rule.starts_at >= rule.ends_at) {
      context.addIssue({
        code: 'custom',
        path: ['ends_at'],
        message: 'Offer end must be after its start.',
      })
    }
    if (
      Boolean(rule.daily_start) !== Boolean(rule.daily_end) ||
      (rule.daily_start !== '' && rule.daily_start === rule.daily_end)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['daily_end'],
        message:
          'Enter both daily times and use different start and end times.',
      })
    }
  })

export const userRatioSchema = z.object({
  user_id: z.number().int().positive(),
  group: z.string().min(1),
  ratio: z
    .number({ error: 'Enter a positive discounted multiplier.' })
    .gt(0, 'Enter a positive discounted multiplier.'),
})
export type UserRatio = z.infer<typeof userRatioSchema>

const gptModel = z
  .string()
  .max(256)
  .regex(/^gpt-[^\s,*@]+$/)
const modelTier = z.enum(['standard', 'priority', 'ultrafast'])
export type ModelTier = z.infer<typeof modelTier>
export const serviceTierSchema = z
  .object({
    group: z.string().min(1),
    mode: z.enum(['client', 'fast', 'ultrafast', 'auto']),
    force_fast: z.boolean().optional(),
    force_ultrafast: z.boolean().optional(),
    free_fast: z.boolean(),
    free_ultrafast: z.boolean(),
    ultrafast_models: z.array(gptModel),
    standard_models: z.array(gptModel),
    model_tiers: z.record(gptModel, modelTier).optional(),
  })
  .refine((rule) => {
    const models = [...rule.ultrafast_models, ...rule.standard_models]
    return new Set(models).size === models.length
  })
export type ServiceTierRule = z.infer<typeof serviceTierSchema>

export const promotionsSchema = z.object({
  revision: z.number().int().nonnegative(),
  user_ratios: z.array(userRatioSchema).optional(),
  service_tiers: z.array(serviceTierSchema).optional(),
  groups: z
    .array(
      z.object({
        group: z.string().min(1),
        promotion: promotionSchema.nullable(),
      })
    )
    .max(1024),
})
export type PromotionForm = z.infer<typeof promotionsSchema>
