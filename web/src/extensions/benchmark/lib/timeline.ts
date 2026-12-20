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
import type { DeletedSlot, RunSummary } from '../types'

export type TimelineSlot = {
  start: number
  runs: RunSummary[]
  deleted: Partial<Record<DeletedSlot['kind'], number>>
}

// Display range is independent of how often a group is checked.
// Preserve every retest in its window so a later pass cannot hide a failure.
export function buildTimeline(
  runs: RunSummary[],
  intervalSeconds: number,
  nextAt: number,
  now: number,
  historyHours = 48,
  deletedSlots: DeletedSlot[] = []
): TimelineSlot[] {
  const interval = Math.max(60, intervalSeconds || 3600)
  const rangeSeconds = historyHours * 3600
  const count = Math.max(1, Math.ceil(rangeSeconds / interval))
  const anchor = nextAt > 0 ? nextAt : now
  const latestStart = anchor + Math.floor((now - anchor) / interval) * interval
  const firstStart = latestStart - (count - 1) * interval
  const slots: TimelineSlot[] = Array.from({ length: count }, (_, i) => ({
    start: firstStart + i * interval,
    runs: [],
    deleted: {},
  }))
  function slotAt(time: number) {
    if (time <= now - rangeSeconds || time > now) return
    return slots[Math.max(0, Math.floor((time - firstStart) / interval))]
  }
  for (const run of runs) {
    slotAt(run.created_at)?.runs.push(run)
  }
  for (const { kind, created_at } of deletedSlots) {
    const slot = slotAt(created_at)
    if (slot) slot.deleted[kind] = Math.max(slot.deleted[kind] ?? 0, created_at)
  }
  for (const slot of slots) {
    slot.runs.sort((a, b) => b.created_at - a.created_at || b.id - a.id)
  }
  return slots
}
