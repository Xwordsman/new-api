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

import { api } from '@/lib/api'
import { splitNonEmptyLines as lines } from '@/lib/content-format'
import { requireServerSuccess } from '@/lib/server-error-message'

const integer = (max: number) => z.number().int().min(1).max(max)
export const schema = z
  .object({
    revision: z.number().int(),
    mode: z.enum(['off', 'shadow', 'enforce']),
    external: z.boolean(),
    channel: z.number().int().nonnegative(),
    model: z.string(),
    api: z.string(),
    timeout: integer(60),
    workers: integer(16),
    capacity: integer(2000),
    first: integer(100),
    interval: integer(1000),
    max_interval: integer(1000),
    sync_risk: z.boolean(),
    system_action: z.boolean(),
    template: z.string(),
    instructions: z.string(),
    targets: z.string(),
    rules: z.record(
      z.string(),
      z.object({
        action: z.string(),
        severity: z.string(),
        confidence: z.number().min(0.5).max(1),
        alert: z.boolean(),
      })
    ),
    keywords: z.string(),
    priority: z.string(),
    match: z.boolean(),
    threshold: integer(100),
    window_hours: integer(168),
    refusals: integer(100),
    key_refusals: integer(1000),
    window_minutes: integer(1440),
    hold_minutes: integer(1440),
    exempt: z.string(),
    retention: integer(365),
    store_excerpts: z.boolean(),
    notify_user: z.boolean(),
    notify_admin: z.boolean(),
    daily_limit: integer(100),
  })
  .superRefine((s, ctx) => {
    const invalid = (field: string) =>
      ctx.addIssue({
        code: 'custom',
        path: [field],
        message: 'Check this value and the permitted limits',
      })
    if (s.external && !s.channel) invalid('channel')
    if (s.external && !s.model) invalid('model')
    if (s.template === 'custom' && !s.instructions.trim()) {
      invalid('instructions')
    }
    if (s.interval > s.max_interval) invalid('max_interval')
    if (s.key_refusals < s.refusals) invalid('key_refusals')
    if (s.window_hours > s.retention * 24) invalid('window_hours')
    if (
      lines(s.exempt).some(
        (v) => !/^[1-9]\d*$/.test(v) || !Number.isSafeInteger(Number(v))
      )
    ) {
      invalid('exempt')
    }
  })
export type ModerationForm = z.infer<typeof schema>
export type Settings = Omit<
  ModerationForm,
  'keywords' | 'priority' | 'exempt'
> & { keywords: string[]; priority: string[]; exempt: number[] }
export function toForm(s: Settings): ModerationForm {
  return {
    ...s,
    keywords: s.keywords.join('\n'),
    priority: s.priority.join('\n'),
    exempt: s.exempt.join('\n'),
  }
}
export function toSettings(s: ModerationForm): Settings {
  return {
    ...s,
    keywords: lines(s.keywords),
    priority: lines(s.priority),
    exempt: lines(s.exempt).map(Number),
  }
}
export type ReviewChannel = {
  id: number
  name: string
  type: number
  models: string
}
export type Assessment = {
  verdict: string
  source: string
  category: string
  severity: string
  confidence: number
  reason: string
  evidence: string
}
export type Row = Assessment & {
  id: number
  user_id: number
  token_id: number
  request_id: string
  created: number
  mode: string
  model: string
  channel_id: number
  group_name: string
  session: string
  reliable: boolean
  action: string
  scope: string
  review: string
  duplicates: number
  retry: number
  excerpt?: string
  partial: string
  reviewer: string
  latency_ms: number
  tokens: number
}
export type Session = {
  id: string
  user_id: number
  token_id: number
  reliable: boolean
  scope: string
  requests: number
  next_check: number
  expires_at: number
  cause: number
  last_seen: number
}
export type RiskUser = {
  user_id: number
  incidents: number
  sessions: number
  keys: number
}
export type Day = {
  day: number
  reviews: number
  refusals: number
  risks: number
  tokens: number
  reviewed: number
  false_positives: number
}
export type Overview = {
  days: Day[]
  timings: {
    mode: string
    samples: number
    median_ms: number
    p95_ms: number
  }[]
  queue: {
    pending: number
    running: number
    dropped: number
    last_error: string
    paused_until: number
  }
}
export type Simulation = {
  sample: { partial: string; priority: boolean; urgent: boolean }
  prompt: string
  assessment: Assessment
  action: string
  tokens: number
  latency_ms: number
}
const base = '/api/extensions/session-moderation/admin'
type Envelope<T> = { success: boolean; message: string; data: T }
export async function read<T>(path: string, params?: Record<string, unknown>) {
  return requireServerSuccess(
    (await api.get<Envelope<T>>(base + path, { params })).data
  ).data
}
export async function save(s: Settings) {
  return requireServerSuccess(
    (await api.put<Envelope<Settings>>(`${base}/settings`, s)).data
  ).data
}
export async function review(input: { id: number; action: string }) {
  return requireServerSuccess(
    (await api.post<Envelope<null>>(`${base}/review`, input)).data
  )
}
export async function simulate(input: {
  settings: Settings
  body?: string
  event_id?: number
  semantic: boolean
}) {
  return requireServerSuccess(
    (await api.post<Envelope<Simulation>>(`${base}/test`, input)).data
  ).data
}
