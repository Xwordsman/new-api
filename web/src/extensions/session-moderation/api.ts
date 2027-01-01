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

export const geminiDecision2 = 'gemini-decision-2'
const integer = (max: number) => z.number().int().min(1).max(max)
export const schema = z
  .object({
    revision: z.number().int(),
    mode: z.enum(['off', 'shadow', 'enforce']),
    external: z.boolean(),
    reviewer: z.enum(['standard', geminiDecision2]),
    gemini_channel: z.number().int().nonnegative(),
    channel: z.number().int().nonnegative(),
    model: z.string(),
    api: z.string(),
    fallback_channel: z.number().int().nonnegative(),
    fallback_model: z.string(),
    max_output: integer(65536).min(256),
    json_mode: z.enum(['text', 'json_object', 'json_schema']),
    context_chars: integer(12000).min(256),
    warn_after: z.number().int().min(0).max(100000),
    additional_keywords: z.boolean(),
    block_message: z.string().max(500),
    groups: z.string(),
    timeout: integer(60),
    workers: integer(16),
    capacity: integer(2000),
    first: integer(100),
    interval: integer(1000),
    max_interval: integer(1000),
    sync_risk: z.boolean(),
    require_urgent: z.boolean(),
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
    store_reasons: z.boolean(),
    store_evidence: z.boolean(),
    excerpt_unsafe: z.boolean(),
    excerpt_uncertain: z.boolean(),
    excerpt_upstream: z.boolean(),
    excerpt_failures: z.boolean(),
    excerpt_history: z.boolean(),
    allow_sample_percent: z.number().int().min(0).max(100),
    excerpt_retention: integer(365),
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
    if (s.reviewer === geminiDecision2) {
      if (s.external && !s.gemini_channel) invalid('gemini_channel')
    } else {
      if (s.external && !s.channel) invalid('channel')
      if (s.external && !s.model) invalid('model')
      if (s.fallback_channel && s.fallback_channel === s.channel) {
        invalid('fallback_channel')
      }
      if (s.fallback_channel && !s.fallback_model) invalid('fallback_model')
    }
    if (lines(s.groups).length > 300) invalid('groups')
    if (
      lines(s.targets).length > 300 ||
      lines(s.targets).some((v) => [...v].length > 200)
    ) {
      invalid('targets')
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
  'keywords' | 'priority' | 'exempt' | 'groups'
> & {
  groups: string[]
  keywords: string[]
  priority: string[]
  exempt: number[]
}
export function toForm(s: Settings): ModerationForm {
  return {
    ...s,
    reviewer: s.reviewer ?? 'standard',
    require_urgent: s.require_urgent ?? false,
    gemini_channel: s.gemini_channel ?? 0,
    store_reasons: s.store_reasons ?? true,
    store_evidence: s.store_evidence ?? s.store_excerpts,
    excerpt_unsafe: s.excerpt_unsafe ?? true,
    excerpt_uncertain: s.excerpt_uncertain ?? true,
    excerpt_upstream: s.excerpt_upstream ?? true,
    excerpt_failures: s.excerpt_failures ?? true,
    excerpt_history: s.excerpt_history ?? false,
    allow_sample_percent: s.allow_sample_percent ?? 0,
    excerpt_retention: s.excerpt_retention ?? 7,
    groups: (s.groups ?? []).join('\n'),
    keywords: s.keywords.join('\n'),
    priority: s.priority.join('\n'),
    exempt: s.exempt.join('\n'),
  }
}
export function toSettings(s: ModerationForm): Settings {
  const fallback =
    s.fallback_channel !== s.channel && s.fallback_model
      ? s.fallback_channel
      : 0
  return {
    ...s,
    groups: lines(s.groups),
    fallback_channel: fallback,
    fallback_model: fallback ? s.fallback_model : '',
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
export type RecordUser = {
  user_id: number
  username: string
}
export type RecordView = 'users' | 'sessions' | 'records' | 'upstream'
export type Row = Assessment &
  RecordUser & {
    id: number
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
    hits?: number
    sessions?: number
    first_seen?: number
    reliable_sessions?: number
    duplicate_hits?: number
    local_verdict?: string
    consumed_quota?: number
    duplicates: number
    retry: number
    excerpt?: string
    preview?: string
    excerpt_status?: 'available' | 'restricted' | 'missing' | 'expired'
    partial: string
    reviewer: string
    latency_ms: number
    tokens: number
  }
export type Session = RecordUser & {
  id: string
  token_id: number
  reliable: boolean
  scope: string
  requests: number
  next_check: number
  expires_at: number
  cause: number
  last_seen: number
}
export type RiskUser = RecordUser & {
  refusals: number
  flagged: number
  top_category: string
  incidents: number
  sessions: number
  keys: number
}
export type Day = {
  day: number
  allowed: number
  blocked: number
  uncertain: number
  errors: number
  partial: number
  checked_sessions: number
  flagged_sessions: number
  violations: number
  reviews: number
  attempts: number
  submitted: number
  excerpts: number
  complete: number
  refusals: number
  reviewed_refusals: number
  blocked_retries: number
  risks: number
  tokens: number
  reviewed: number
  false_positives: number
}
export type Overview = {
  gateway?: { day: number; requests: number; covered: number }[] | null
  sampling?: { day: number; requests: number; inputs: number; since: number }[]
  failures: { verdict: string; partial: string; hits: number }[]
  distribution: { category: string; action: string; hits: number }[]
  days: Day[]
  timings: {
    mode: string
    samples: number
    median_ms: number
    p95_ms: number
  }[]
  queue?: {
    checked: number
    allowed: number
    errors: number
    blocked_requests: number
    pending: number
    running: number
    skipped: number
    failures: number
    dropped: number
    last_error: string
    paused_until: number
  }
}
export type Simulation = {
  sample: { partial: string; priority: boolean; urgent: boolean }
  reviewer: string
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
