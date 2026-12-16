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
import { describe, expect, it } from 'vitest'

import {
  buildOverviewUsage,
  groupUsage,
  summarizeUsers,
} from '../overview-usage'

const hour = new Date(2026, 11, 16, 9).getTime()
const sample = (hoursAgo: number, count: number, model = 'alpha') => ({
  model_name: model,
  created_at: hour / 1000 - hoursAgo * 3600,
  count,
  quota: count * 10,
  token_used: 100 * count,
})

describe('overview usage', () => {
  it('includes the current hour and 23 earlier buckets, independently of the calendar', () => {
    const usage = buildOverviewUsage(
      [
        sample(24, 1),
        sample(23, 3),
        sample(0, 2),
        sample(0, 1, 'beta'),
        sample(-1, 5),
      ],
      hour,
      1,
      1
    )
    expect(usage.totals).toEqual({ count: 6, quota: 60, token_used: 600 })
    expect(usage.buckets).toHaveLength(24)
    expect(usage.buckets[0].count).toBe(3)
    expect(usage.buckets[1].count).toBe(0)
    expect(usage.buckets[23].count).toBe(3)
    expect(usage.models[0].series[23].count).toBe(2)
    expect(usage.history.count).toBe(3)
    expect(usage.weekHours).toHaveLength(168)
    expect(usage.weekHours.filter(Boolean)).toHaveLength(24)
    // Tuesday at 10:00 through Wednesday at 09:00, inclusive.
    expect(usage.weekHours[24 + 9]).toBeNull()
    expect(usage.weekHours[24 + 10]?.count).toBe(3)
    expect(usage.weekHours[24 + 11]?.count).toBe(0)
    expect(usage.weekHours[48 + 9]?.count).toBe(3)
    expect(usage.weekHours[48 + 10]).toBeNull()
  })

  it('sums matching local weekdays and hours only within the chosen period', () => {
    const usage = buildOverviewUsage(
      [
        sample(0, 2),
        sample(168, 3),
        sample(168, 1, 'beta'),
        sample(336, 10),
        sample(-1, 5),
      ],
      hour,
      14,
      365
    )
    expect(usage.weekHours.filter(Boolean)).toHaveLength(168)
    expect(usage.weekHours[48 + 9]).toEqual({
      count: 6,
      quota: 60,
      token_used: 600,
    })
    expect(usage.weekHours[48 + 10]?.count).toBe(0)
    expect(usage.history.count).toBe(16)
  })

  it('keeps missing days in weekly totals and counts consecutive calendar days', () => {
    const rows = [0, 1, 3, 4, 5, 7, 14].map((days) => sample(days * 24, 1))
    const usage = buildOverviewUsage(rows, hour, 7, 14)
    expect(usage.buckets.map((day) => day.count)).toEqual([0, 1, 1, 1, 0, 1, 1])
    expect(usage.totals.quota).toBe(50)
    expect(usage.previousCost).toBe(10)
    expect(usage.weekCost).toBe(50)
    expect(usage.activeDays).toBe(6)
    expect(usage.streak).toBe(2)
    expect(usage.longest).toBe(3)
  })

  it('ranks models by tokens summed across each day including days outside the selected period', () => {
    const usage = buildOverviewUsage(
      [
        sample(48, 2),
        sample(49, 2),
        { ...sample(50, 8, 'beta'), token_used: 350 },
        sample(0, 1, 'gamma'),
      ],
      hour,
      1,
      3
    )
    expect(usage.daily[0]).toMatchObject({
      activeModels: 2,
      topModel: 'alpha',
      token_used: 750,
      count: 12,
    })
    expect(usage.daily[1]).toMatchObject({
      activeModels: 0,
      topModel: '',
      count: 0,
    })
    expect(usage.daily[2]).toMatchObject({ activeModels: 1, topModel: 'gamma' })
  })

  it('ranks active users by combined spend and counts each user once per period and day', () => {
    const rows = [
      { ...sample(1, 2), username: 'one' },
      { ...sample(2, 2), username: 'one' },
      { ...sample(24, 2), username: 'one' },
      { ...sample(0, 5), username: 'two' },
      { ...sample(0, 0), username: 'unused' },
      { ...sample(0, 8), username: '' },
      { ...sample(0, 1), username: 'free', quota: 0 },
    ]
    const summary = summarizeUsers(rows, buildOverviewUsage(rows, hour, 7, 30))
    expect(summary.active).toBe(3)
    expect(summary.series).toEqual([0, 0, 0, 0, 0, 1, 3])
    expect(summary.total).toBe(110)
    expect(summary.ranking.map((row) => row.name)).toEqual([
      'one',
      'two',
      'free',
    ])
    expect(summary.ranking[0]).toMatchObject({ count: 6, quota: 60 })
  })

  it('uses channel ids to keep identically named channels distinct', () => {
    const rows = [
      { channel_id: 3, channel_name: 'East', quota: 40 },
      { channel_id: 4, channel_name: 'East', quota: 10 },
      { channel_id: 4, channel_name: 'East', quota: 20 },
    ]
    expect(groupUsage(rows, 'channel').items).toMatchObject([
      { id: 3, name: 'East', quota: 40 },
      { id: 4, name: 'East', quota: 30 },
    ])
  })

  it('distinguishes equally named keys while combining their group totals', () => {
    const rows = [
      { token_id: 3, token_name: 'key', use_group: 'A', quota: 40 },
      { token_id: 4, token_name: 'key', use_group: 'A', quota: 10 },
      { token_id: 4, token_name: 'key', use_group: 'B', quota: 20 },
    ]
    expect(groupUsage(rows, 'key').items.map((item) => item.quota)).toEqual([
      40, 30,
    ])
    expect(groupUsage(rows, 'group').items.map((item) => item.quota)).toEqual([
      50, 20,
    ])
  })
})
