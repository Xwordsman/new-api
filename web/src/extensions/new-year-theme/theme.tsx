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
import { Sparkles } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { useStatus } from '@/hooks/use-status'
import { readThemePreference, writeThemePreference } from '@/lib/theme-storage'

import { celebrationYear, NewYearContext } from './context'

import './theme.css'

const preference = 'newapi:theme:v1:new-year'

export function NewYearThemeProvider({ children }: { children: ReactNode }) {
  const { status } = useStatus()
  const schedule = status?.new_year_theme
  const [visible, setVisibility] = useState(
    () =>
      readThemePreference(
        preference,
        new Set(['hidden', 'visible']),
        'visible'
      ) !== 'hidden'
  )
  const [now, setNow] = useState(Date.now)
  const start = (schedule?.starts_at ?? 0) * 1000
  const end = (schedule?.ends_at ?? 0) * 1000
  const enabled = schedule?.enabled === true && start > 0 && end > start
  const available = enabled && now >= start && now < end
  const year = available && visible ? celebrationYear(start / 1000) : undefined

  useEffect(() => {
    if (!enabled) return
    let timer: number
    function refresh() {
      window.clearTimeout(timer)
      const time = Date.now()
      setNow(time)
      if (time >= end) return
      const next = time < start ? start : end
      // Long schedules can exceed the browser's signed 32-bit timer limit.
      timer = window.setTimeout(refresh, Math.min(next - time, 2_147_483_647))
    }
    refresh()
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [enabled, start, end])

  useEffect(() => {
    if (!year) return
    document.documentElement.dataset.newYear = year
    return () => {
      delete document.documentElement.dataset.newYear
    }
  }, [year])

  return (
    <NewYearContext.Provider
      value={{
        available,
        expired: enabled && now >= end,
        year,
        setVisible(value) {
          setVisibility(value)
          writeThemePreference(preference, value ? null : 'hidden')
        },
      }}
    >
      {children}
    </NewYearContext.Provider>
  )
}

export function NewYearBadge({ year }: { year: string }) {
  const { t } = useTranslation()
  return (
    <Badge variant='outline' className='new-year-badge'>
      <Sparkles aria-hidden />
      {t("New Year's Day")}
      <span>{year}</span>
    </Badge>
  )
}
