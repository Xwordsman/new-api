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
export type BenchmarkProtocol = 'auto' | 'chat' | 'responses' | 'alternate'

export type BenchmarkGroupSettings = {
  protocol?: BenchmarkProtocol | ''
  group: string
  model: string
  enabled: boolean
  interval_minutes: number
  candy_enabled: boolean
  svg_enabled: boolean
}

export type BenchmarkSettings = {
  protocol: BenchmarkProtocol
  revision: number
  enabled: boolean
  admin_only: boolean
  candy_enabled: boolean
  svg_enabled: boolean
  start_at: number
  interval_minutes: number
  timeout_seconds: number
  history_hours: number
  candy_max_tokens: number
  svg_max_tokens: number
  retention_days: number
  candy_prompt: string
  candy_answer: string
  svg_prompts: { name: string; prompt: string; enabled: boolean }[]
  groups: BenchmarkGroupSettings[]
}

export type SettingsResponse = {
  settings: BenchmarkSettings
  available_groups: { group: string; models: string[] }[]
}

export type RunStatus =
  | 'running'
  | 'passed'
  | 'wrong_answer'
  | 'invalid'
  | 'truncated'
  | 'request_failed'
  | 'timeout'
  | 'interrupted'
export type RunSummary = {
  id: number
  kind: 'candy' | 'svg'
  status: RunStatus
  created_at: number
  latency_ms: number
  prompt_name: string
  manual?: boolean
  source_run_id?: number
  root_run_id?: number
  quality?: '' | 'normal' | 'suspected' | 'abnormal'
  quality_reason?: string
  reviewed_at?: number
  model?: string
}

export type BenchmarkRun = RunSummary & {
  can_regenerate?: boolean
  admin_metrics?: {
    channel_id: number
    protocol: 'chat' | 'responses' | ''
    cached_tokens: number | null
    quota: number | null
    ttft_ms: number | null
  }
  group: string
  model: string
  prompt: string
  expected: string
  output: string
  error_code: string
  finished_at: number
  input_tokens: number
  output_tokens: number
  manual: boolean
  versions?: RunSummary[]
}

export type ProtocolStats = {
  channel_id: number
  model: string
  prompt_name: string
  prompt_id: number
  protocol: 'chat' | 'responses'
  attempts: number
  passed: number
  cache_samples: number
  input_tokens: number
  cached_tokens: number
  billed: number
  quota: number
  timed: number
  ttft_ms: number
}

export type Totals = {
  candy_total: number
  candy_passed: number
  svg_total: number
  svg_passed: number
  anomalies: number
  awaiting_review?: number
  manual_total?: number
}

export type HistorySelection = { group: string; after: number; before: number }
export type CleanupPreview = { ids: number[]; count: number }

export type DeletedSlot = Pick<RunSummary, 'kind' | 'created_at'>

export type BenchmarkGroup = BenchmarkGroupSettings & {
  interval_seconds: number
  next_at: number
  runs: RunSummary[]
  deleted_slots?: DeletedSlot[]
  totals: Totals
}

export type Snapshot = {
  enabled: boolean
  updated_at: number
  refresh_seconds: number
  history_hours: number
  groups: BenchmarkGroup[]
  summary: Totals
}

export type RunSelection = {
  id: number
  artworkIds?: number[]
}

export type Artworks = {
  items: (RunSummary & { group: string; model: string })[]
  total: number
  page: number
  page_size: number
}
