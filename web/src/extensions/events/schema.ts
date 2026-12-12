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
import type { TFunction } from 'i18next'
import { z } from 'zod'

export const doubleImage = '/images/moto-double12.webp'
const destination = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => {
    if (!value) return true
    if (
      !value.startsWith('https://') ||
      value.startsWith('https:///') ||
      /[\\\s]/.test(value) ||
      !URL.canParse(value)
    ) {
      return false
    }
    return !value.slice(8).split(/[/?#]/, 1)[0].includes('@')
  }, 'Enter a valid HTTPS URL')

export const campaignSchema = z
  .object({
    slug: z
      .string()
      .max(64)
      .regex(
        /^[a-z0-9]+(-[a-z0-9]+)*$/,
        'Use lowercase letters, numbers and hyphens'
      ),
    state: z.enum(['draft', 'published', 'offline', 'archived']),
    starts_at: z.number().int().positive(),
    ends_at: z.number().int().positive().max(253402300799),
    title: z.string().trim().min(1).max(80),
    subtitle: z.string().max(300),
    image: z.union([z.literal(doubleImage), destination]),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    nav_label: z.string().trim().max(16),
    icon: z.enum(['gift', 'sparkles', 'zap']),
    cta: z.string().trim().max(32),
    countdown: z.boolean(),
    tiers: z
      .array(
        z.object({
          amount: z.number().int().positive().max(1000000),
          bonus: z.number().int().min(0).max(1000000),
          url: destination.optional(),
        })
      )
      .min(1)
      .max(24),
    recommended: z.number().int(),
    groups: z.array(z.string()).max(64),
    rules: z.string().max(8000),
    faq: z.string().max(8000),
  })
  .refine((e) => e.ends_at > e.starts_at, 'End time must be after start time')
  .refine(
    (e) =>
      e.tiers.every(
        (tier, i) => i === 0 || tier.amount > e.tiers[i - 1].amount
      ),
    'Enter tiers in increasing order'
  )
  .refine(
    (e) => e.tiers.some((tier) => tier.amount === e.recommended),
    'Select a recommended tier'
  )

export type Campaign = z.infer<typeof campaignSchema>

export function newCampaign(
  t: TFunction,
  double: boolean,
  now = Date.now()
): Campaign {
  const year = new Date(now + 8 * 3600000).getUTCFullYear()
  let start = Math.floor(now / 60000) * 60
  if (double) {
    start = Date.UTC(year, 11, 11, 16) / 1000
    if (start + 172800 <= now / 1000) {
      start = Date.UTC(year + 1, 11, 11, 16) / 1000
    }
  }
  return {
    title: double ? t('Double 12 specials') : '',
    subtitle: double
      ? t('Top up from ¥50. We cover all transaction fees while supplies last.')
      : '',
    slug: double ? `1212-${new Date(start * 1000).getUTCFullYear()}` : '',
    state: 'draft',
    starts_at: start,
    ends_at: start + 172800,
    image: double ? doubleImage : '',
    color: '#d5251c',
    nav_label: double ? '12.12' : t('Special offers'),
    icon: 'gift',
    countdown: true,
    cta: t('Buy a code'),
    tiers: double
      ? [
          [50, 3],
          [100, 7],
          [200, 15],
          [500, 40],
          [1000, 85],
          [2000, 180],
        ].map(([amount, bonus]) => ({ amount, bonus }))
      : [{ amount: 100, bonus: 0 }],
    recommended: double ? 200 : 100,
    groups: [],
    rules: double
      ? t(
          'Only the listed tiers qualify. The bonus is included in the code value. Redeem the code in your wallet.'
        )
      : '',
    faq: double
      ? t(
          '**Can I combine smaller purchases?**\n\nEach code has its own fixed value. Purchases are counted separately.'
        )
      : '',
  }
}
