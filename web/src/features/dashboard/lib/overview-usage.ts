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
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatCompactNumber, formatNumber } from '@/lib/format'

import type { FlowQuotaDataItem, QuotaDataItem } from '../types'

export type UsageMetric = 'quota' | 'count' | 'token_used'
export type UsageTotals = Record<UsageMetric, number>
export type UsageBucket = UsageTotals & { start: number; end: number }
export type DailyUsage = UsageBucket & {
  activeModels: number
  topModel: string
}
export type ModelUsage = UsageTotals & { name: string; series: UsageTotals[] }
export type OverviewUsage = ReturnType<typeof buildOverviewUsage>

export function formatUsage(
  value: number,
  metric: UsageMetric,
  locale: string | undefined,
  compact = false
) {
  if (metric === 'quota') {
    return formatQuotaWithCurrency(value, {
      locale,
      digitsLarge: 2,
      digitsSmall: 4,
      abbreviate: true,
    })
  }
  return compact
    ? formatCompactNumber(value, locale)
    : formatNumber(value, locale)
}

function emptyTotals(): UsageTotals {
  return { quota: 0, token_used: 0, count: 0 }
}

function addUsage(target: UsageTotals, item: Partial<UsageTotals>) {
  target.quota += Number(item.quota) || 0
  target.token_used += Number(item.token_used) || 0
  target.count += Number(item.count) || 0
}

export function dayStart(time: number, offset = 0) {
  const date = new Date(time)
  date.setDate(date.getDate() + offset)
  return date.setHours(0, 0, 0, 0)
}

const HOUR = 3600000

function localWeekHour(time: number): number {
  const date = new Date(time)
  const weekday = (date.getDay() + 6) % 7
  return weekday * 24 + date.getHours()
}

// The API stores hourly samples in seconds. Log filters use inclusive milliseconds.
export function periodStart(hour: number, days: number) {
  return days === 1 ? hour - 23 * HOUR : dayStart(hour, 1 - days)
}

export function buildOverviewUsage(
  rows: QuotaDataItem[],
  hour: number,
  days: number,
  historyDays: number
) {
  const start = periodStart(hour, days)
  const daily: DailyUsage[] = Array.from({ length: historyDays }, (_, i) => ({
    ...emptyTotals(),
    activeModels: 0,
    topModel: '',
    start: dayStart(hour, i + 1 - historyDays),
    end: dayStart(hour, i + 2 - historyDays) - 1,
  }))
  const dates = new Map(daily.map((day) => [day.start, day]))
  const buckets: UsageBucket[] =
    days === 1
      ? Array.from({ length: 24 }, (_, i) => ({
          ...emptyTotals(),
          start: start + i * HOUR,
          end: start + (i + 1) * HOUR - 1,
        }))
      : daily.slice(-days)
  const indices = new Map(buckets.map((bucket, i) => [bucket.start, i]))
  // Only elapsed hours have a sample slot. Repeated local hours share one slot.
  const weekHours = Array<UsageTotals | null>(7 * 24).fill(null)
  for (let time = hour; time >= start; time -= HOUR) {
    weekHours[localWeekHour(time)] ??= emptyTotals()
  }
  const byModel = new Map<string, ModelUsage>()
  const totals = emptyTotals()
  const dailyModels = new Map<number, Map<string, number>>()
  for (const item of rows) {
    const time = item.created_at * 1000
    if (time >= hour + HOUR) continue
    const date = dayStart(time)
    const name = item.model_name || ''
    const day = dates.get(date)
    if (day) {
      addUsage(day, item)
      if (name && (item.count || item.token_used || item.quota)) {
        const tokens = dailyModels.get(date) ?? new Map<string, number>()
        tokens.set(
          name,
          (tokens.get(name) ?? 0) + (Number(item.token_used) || 0)
        )
        dailyModels.set(date, tokens)
      }
    }
    const index = indices.get(
      days === 1 ? Math.floor(time / HOUR) * HOUR : date
    )
    if (index === undefined) continue
    const slot = weekHours[localWeekHour(time)]
    if (slot) addUsage(slot, item)
    if (days === 1) addUsage(buckets[index], item)
    addUsage(totals, item)
    let model = byModel.get(name)
    if (!model) {
      model = { name, ...emptyTotals(), series: buckets.map(emptyTotals) }
      byModel.set(name, model)
    }
    addUsage(model, item)
    addUsage(model.series[index], item)
  }
  let activeDays = 0
  let streak = 0
  let longest = 0
  const history = emptyTotals()
  for (const day of daily) {
    const tokens = dailyModels.get(day.start)
    if (tokens) {
      day.activeModels = tokens.size
      let highest = 0
      for (const [model, count] of tokens) {
        if (count > highest) {
          day.topModel = model
          highest = count
        }
      }
    }
    addUsage(history, day)
    if (day.count > 0) {
      activeDays++
      streak++
      longest = Math.max(longest, streak)
    } else streak = 0
  }
  const models = [...byModel.values()].sort(
    (a, b) => b.quota - a.quota || b.count - a.count
  )
  const weekCost = daily.slice(-7).reduce((sum, day) => sum + day.quota, 0)
  const previousCost = daily
    .slice(-14, -7)
    .reduce((sum, day) => sum + day.quota, 0)
  return {
    totals,
    models,
    buckets,
    weekHours,
    days,
    daily,
    history,
    activeDays,
    streak,
    longest,
    weekCost,
    previousCost,
  }
}

export function summarizeUsers(rows: QuotaDataItem[], usage: OverviewUsage) {
  const users = new Map<string, { name: string } & UsageTotals>()
  const activeByTime = new Map(
    usage.buckets.map(({ start }) => [start, new Set<string>()])
  )
  let total = 0
  for (const row of rows) {
    const name = row.username
    if (!name || !row.count || row.count <= 0) continue
    const time = row.created_at * 1000
    const start =
      usage.days === 1 ? Math.floor(time / HOUR) * HOUR : dayStart(time)
    const active = activeByTime.get(start)
    if (!active) continue
    active.add(name)
    const user = users.get(name) ?? { name, ...emptyTotals() }
    addUsage(user, row)
    users.set(name, user)
    total += Number(row.quota) || 0
  }
  return {
    active: users.size,
    series: Array.from(activeByTime.values(), (names) => names.size),
    total,
    ranking: [...users.values()]
      .sort((a, b) => b.quota - a.quota || b.count - a.count)
      .slice(0, 5),
  }
}

export type SpendDimension = 'key' | 'group' | 'channel'

export function groupUsage(
  rows: FlowQuotaDataItem[],
  dimension: SpendDimension
) {
  const groups = new Map<
    string | number,
    UsageTotals & { id: string | number; name: string }
  >()
  let total = 0
  for (const row of rows) {
    let name = row.use_group || ''
    let id: string | number = name
    if (dimension === 'key') {
      name = row.token_name || ''
      id = row.token_id || name
    } else if (dimension === 'channel') {
      name = row.channel_name || ''
      id = row.channel_id ?? 0
    }
    const group = groups.get(id) ?? { id, name, ...emptyTotals() }
    addUsage(group, row)
    groups.set(id, group)
    total += Number(row.quota) || 0
  }
  return {
    total,
    items: [...groups.values()].sort(
      (a, b) => b.quota - a.quota || b.count - a.count
    ),
  }
}
