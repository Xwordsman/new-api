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
import { createContext, useContext } from 'react'

import { beijingDate } from '@/lib/time'

export type NewYearSchedule = {
  enabled: boolean
  starts_at: number
  ends_at: number
}

export const NewYearContext = createContext<{
  available: boolean
  expired: boolean
  year?: string
  setVisible?: (visible: boolean) => void
}>({ available: false, expired: false })

export function useNewYearTheme() {
  return useContext(NewYearContext)
}

export function celebrationYear(epoch: number) {
  const start = beijingDate(epoch)
  if (!start) return ''
  return String(start.getFullYear() + (start.getMonth() === 11 ? 1 : 0))
}
