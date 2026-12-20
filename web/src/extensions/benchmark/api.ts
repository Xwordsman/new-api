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
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type {
  Artworks,
  BenchmarkRun,
  BenchmarkSettings,
  SettingsResponse,
  Snapshot,
  RunSummary,
  HistorySelection,
  CleanupPreview,
  ProtocolStats,
} from './types'

type Envelope<T> = { success: boolean; message: string; data: T }
const base = '/api/extensions/benchmark'

export async function getBenchmarkSettings(): Promise<SettingsResponse> {
  return requireServerSuccess(
    (await api.get<Envelope<SettingsResponse>>(`${base}/admin/settings`)).data
  ).data
}

export async function saveBenchmarkSettings(
  settings: BenchmarkSettings
): Promise<BenchmarkSettings> {
  return requireServerSuccess(
    (
      await api.put<Envelope<BenchmarkSettings>>(
        `${base}/admin/settings`,
        settings
      )
    ).data
  ).data
}

export async function getBenchmarkSnapshot(): Promise<Snapshot> {
  return requireServerSuccess(
    (await api.get<Envelope<Snapshot>>(`${base}/snapshot`)).data
  ).data
}

export async function getProtocolComparison(
  group: string,
  kind: BenchmarkRun['kind']
) {
  return requireServerSuccess(
    (
      await api.get<Envelope<ProtocolStats[]>>(`${base}/admin/comparison`, {
        params: { group, kind },
      })
    ).data
  ).data
}

export async function getBenchmarkRun(
  id: number,
  latest = false
): Promise<BenchmarkRun> {
  return requireServerSuccess(
    (
      await api.get<Envelope<BenchmarkRun>>(`${base}/runs/${id}`, {
        params: { latest },
      })
    ).data
  ).data
}

export async function reviewBenchmarkRun(
  id: number,
  quality: RunSummary['quality'],
  reason: string,
  reviewedAt: number
) {
  return requireServerSuccess(
    (
      await api.put<Envelope<{ reviewed_at: number }>>(
        `${base}/admin/runs/${id}/quality`,
        { quality, reason, reviewed_at: reviewedAt }
      )
    ).data
  ).data
}

export async function deleteBenchmarkRun(id: number) {
  return requireServerSuccess(
    (
      await api.delete<
        Envelope<{ deleted_count: number; next_run_id: number }>
      >(`${base}/admin/runs/${id}`)
    ).data
  ).data
}

export async function previewBenchmarkCleanup(
  selection: HistorySelection
): Promise<CleanupPreview> {
  return requireServerSuccess(
    (
      await api.post<Envelope<CleanupPreview>>(`${base}/admin/cleanup`, {
        ...selection,
        preview: true,
      })
    ).data
  ).data
}

export async function cleanupBenchmarkRuns(
  selection: HistorySelection,
  ids: number[]
) {
  return requireServerSuccess(
    (
      await api.post<Envelope<{ deleted_count: number }>>(
        `${base}/admin/cleanup`,
        { ...selection, ids, preview: false }
      )
    ).data
  ).data
}

export async function getBenchmarkArtworks(
  page: number,
  group: string
): Promise<Artworks> {
  return requireServerSuccess(
    (
      await api.get<Envelope<Artworks>>(`${base}/artworks`, {
        params: { page, group, page_size: 18 },
      })
    ).data
  ).data
}

export async function regenerateBenchmarkRun(
  id: number
): Promise<BenchmarkRun> {
  return requireServerSuccess(
    (
      await api.post<Envelope<BenchmarkRun>>(
        `${base}/admin/runs/${id}/regenerate`
      )
    ).data
  ).data
}
