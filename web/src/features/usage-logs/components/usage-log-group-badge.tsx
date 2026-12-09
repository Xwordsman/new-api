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
import {
  createContext,
  useContext,
  useMemo,
  type CSSProperties,
  type ReactNode,
} from 'react'

import { GroupBadge } from '@/components/group-badge'
import { cn } from '@/lib/utils'

import type { UsageLog } from '../data/schema'
import { parseLogOther } from '../lib/format'
import { useUsageLogsContext } from './usage-logs-provider'

const goldenAngle = 137.50776405003785
const GroupHueContext = createContext<ReadonlyMap<string, number>>(new Map())

export function UsageLogGroupColors(props: {
  groups?: readonly string[]
  logs?: readonly UsageLog[]
  children: ReactNode
}) {
  const hues = useMemo(() => {
    const configured = (props.groups ?? [])
      .map((group) => group.trim())
      .filter(Boolean)
    const names = new Set(configured.sort())
    const historical = new Set<string>()
    for (const log of props.logs ?? []) {
      const value = log.group || parseLogOther(log.other)?.group
      const group = typeof value === 'string' ? value.trim() : ''
      if (group && !names.has(group)) historical.add(group)
    }
    // Keep configured colors stable when filtering or paging through historical groups.
    const historicalNames = [...historical].sort()
    const ordered = [...names, ...historicalNames]
    return new Map(
      ordered.map((group, index) => [group, (25 + goldenAngle * index) % 360])
    )
  }, [props.groups, props.logs])

  return (
    <GroupHueContext.Provider value={hues}>
      {props.children}
    </GroupHueContext.Provider>
  )
}

export function UsageLogGroupBadge(props: {
  group: string
  className?: string
}) {
  const { sensitiveVisible } = useUsageLogsContext()
  const hues = useContext(GroupHueContext)
  const hue = sensitiveVisible ? hues.get(props.group.trim()) : undefined

  return (
    <GroupBadge
      group={sensitiveVisible ? props.group : undefined}
      label={sensitiveVisible ? undefined : '••••'}
      type='text'
      className={cn(
        hue != null &&
          'text-[color:oklch(var(--log-group-lightness)_0.12_var(--log-group-hue))] [--log-group-lightness:0.46] dark:[--log-group-lightness:0.8]',
        props.className
      )}
      style={
        hue != null ? ({ '--log-group-hue': hue } as CSSProperties) : undefined
      }
    />
  )
}
