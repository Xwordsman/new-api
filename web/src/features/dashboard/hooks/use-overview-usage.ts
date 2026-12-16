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
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'

import { useAccountBalance } from '@/hooks/use-account-balance'
import { useStatus } from '@/hooks/use-status'
import { ROLE } from '@/lib/roles'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import {
  getFlowQuotaDates,
  getUserQuotaDates,
  getUserQuotaDataByUsers,
} from '../api'
import {
  buildOverviewUsage,
  dayStart,
  periodStart,
  summarizeUsers,
} from '../lib/overview-usage'
import type { QuotaDataItem } from '../types'

const calendarDays = 365

function currentHour() {
  return Math.floor(Date.now() / 3600000) * 3600000
}

async function loadOverviewUsage(
  startTime: number,
  endTime: number,
  isAdmin: boolean
) {
  const result = await getUserQuotaDates(
    {
      start_timestamp: Math.floor(startTime / 1000),
      end_timestamp: Math.floor(endTime / 1000),
      default_time: 'hour',
    },
    isAdmin
  )
  return requireServerSuccess(result).data ?? []
}

export function useOverviewUsage() {
  const user = useAuthStore((state) => state.auth.user)
  const { status } = useStatus()
  const isAdmin = (user?.role ?? 0) >= ROLE.ADMIN
  const balance = useAccountBalance(!isAdmin)
  const maxDays = isAdmin ? 365 : status?.log_max_range_days || 365
  const [range, setDays] = useState(1)
  const days = range <= maxDays ? range : 1
  const [hour, setHour] = useState(currentHour)
  useEffect(() => {
    const timer = window.setInterval(() => setHour(currentHour()), 60000)
    return () => window.clearInterval(timer)
  }, [])
  const endTime = hour + 3600000 - 1
  const earliestTime = endTime + 1 - maxDays * 86400000
  const startTime = Math.max(periodStart(hour, days), earliestTime)
  const search = { startTime, endTime }
  const period = {
    start_timestamp: Math.floor(startTime / 1000),
    end_timestamp: Math.floor(endTime / 1000),
  }
  // A one-day search limit still allows the full 24 hourly buckets across midnight.
  const firstDay = Math.max(
    earliestTime,
    Math.min(dayStart(hour, 1 - Math.min(30, maxDays)), periodStart(hour, 1))
  )
  const historyStart = dayStart(hour, 1 - calendarDays)
  const common = {
    enabled: !!user?.id && !!status,
    staleTime: 60_000,
    refetchInterval: 300_000,
  }
  const scope = ['dashboard', 'overview', user?.id, user?.role] as const
  const history = useQuery({
    ...common,
    queryKey: [...scope, 'models', firstDay, hour],
    queryFn: () => loadOverviewUsage(firstDay, endTime, isAdmin),
  })
  const older = useQuery({
    queryKey: [...scope, 'models', historyStart, firstDay - 1, maxDays],
    queryFn: async ({ signal }) => {
      // The self endpoint limits the span of a single query. Keep windows disjoint.
      const windows: QuotaDataItem[][] = []
      const span = maxDays * 86400000
      for (let start = historyStart; start < firstDay; start += span) {
        signal.throwIfAborted()
        const end = Math.min(firstDay, start + span) - 1
        windows.push(await loadOverviewUsage(start, end, isAdmin))
      }
      return windows.flat()
    },
    enabled: common.enabled && !!history.data,
    staleTime: 3600000,
  })
  const flow = useQuery({
    ...common,
    queryKey: [...scope, 'flow', startTime, hour],
    queryFn: async () =>
      requireServerSuccess(
        await getFlowQuotaDates({ ...period, default_time: 'hour' }, isAdmin)
      ).data ?? [],
  })
  const users = useQuery({
    ...common,
    enabled: common.enabled && isAdmin,
    queryKey: [...scope, 'users', startTime, hour],
    queryFn: async () =>
      requireServerSuccess(await getUserQuotaDataByUsers(period)).data ?? [],
  })
  const olderRows = older.data
  const usage = useMemo(() => {
    const rows = history.data ?? []
    return buildOverviewUsage(
      olderRows ? [...olderRows, ...rows] : rows,
      hour,
      days,
      calendarDays
    )
  }, [history.data, olderRows, hour, days])
  const userStats = useMemo(
    () => summarizeUsers(users.data ?? [], usage),
    [users.data, usage]
  )
  return {
    isAdmin,
    users,
    userStats,
    usage,
    days,
    setDays,
    maxDays,
    search,
    history,
    heatmapHistory: history.data ? older : history,
    flow,
    quota: balance.data?.quota ?? user?.quota ?? 0,
    usedQuota: balance.data?.usedQuota ?? user?.used_quota ?? 0,
    requestCount: balance.data?.requestCount ?? user?.request_count ?? 0,
    refreshing:
      (isAdmin ? users.isFetching : balance.isFetching) ||
      history.isFetching ||
      older.isFetching ||
      flow.isFetching,
    refresh() {
      setHour(currentHour())
      if (isAdmin) void users.refetch()
      else void balance.refetch()
      void history.refetch()
      if (history.data) void older.refetch()
      void flow.refetch()
    },
  }
}

export type OverviewUsageDashboard = ReturnType<typeof useOverviewUsage>
