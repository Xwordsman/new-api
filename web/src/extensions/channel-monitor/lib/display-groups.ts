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
import type { MonitorGroup, MonitorMetrics, MonitorSnapshot } from '../types'

export type DisplayGroup = MonitorGroup & { simulated?: boolean }

// Rounded medians from healthy groups in a 10,000-request sample on 2026-12-17.
const reference = {
  success_rate: 99,
  ttft_seconds: 6.8,
  tokens_per_second: 45,
  cache_hit_rate: 74,
}

function median(
  samples: MonitorMetrics[],
  metric: keyof typeof reference
): number | undefined {
  const values = samples
    .map((sample) => sample[metric])
    .filter((value): value is number => value != null && Number.isFinite(value))
    .sort((a, b) => a - b)
  if (!values.length) return undefined
  const middle = Math.floor(values.length / 2)
  if (values.length % 2) return values[middle]
  return (values[middle - 1] + values[middle]) / 2
}

function referenceMetrics(
  samples: MonitorMetrics[],
  fallback: typeof reference
) {
  return {
    success_rate: median(samples, 'success_rate') ?? fallback.success_rate,
    ttft_seconds: median(samples, 'ttft_seconds') ?? fallback.ttft_seconds,
    tokens_per_second:
      median(samples, 'tokens_per_second') ?? fallback.tokens_per_second,
    cache_hit_rate:
      median(samples, 'cache_hit_rate') ?? fallback.cache_hit_rate,
  }
}

export function getDisplayGroups(
  snapshot: MonitorSnapshot,
  isAdmin: boolean
): DisplayGroup[] {
  const groups = snapshot.groups
  if (
    isAdmin ||
    !snapshot.consume_logs_enabled ||
    !snapshot.error_logs_enabled
  ) {
    return groups
  }

  const healthy = groups.filter(
    (group) =>
      group.status === 'healthy' &&
      group.status_source !== 'probe' &&
      group.success_rate != null
  )
  const fallback = referenceMetrics(healthy, reference)
  const peers = healthy.flatMap((group) =>
    group.models.filter(
      (model) =>
        model.enabled && model.success_rate != null && model.success_rate >= 80
    )
  )

  return groups.map((group) => {
    // Only the enabled idle display option produces idle buckets. Unknown
    // periods, local errors and probes must never qualify as a fully idle row.
    if (
      group.status !== 'idle' ||
      group.status_source === 'probe' ||
      group.success_rate != null ||
      group.outcomes ||
      !group.timeline.length ||
      !group.timeline.every((period) => period.status === 'idle')
    ) {
      return group
    }
    const models = new Set(
      group.models.filter((model) => model.enabled).map((model) => model.model)
    )
    const matches = peers.filter((peer) => models.has(peer.model))
    return {
      ...group,
      ...referenceMetrics(matches, fallback),
      status: 'healthy',
      status_source: undefined,
      simulated: true,
    }
  })
}
