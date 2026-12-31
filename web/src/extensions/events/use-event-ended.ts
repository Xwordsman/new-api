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

import { useEffect, useState } from 'react'

export function useEventEnded(
  ends: number,
  now: number,
  receivedAt: number,
  preview = false
) {
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    if (preview || ends <= now) return
    const remaining = receivedAt + (ends - now) * 1000 - Date.now()
    if (remaining > 2147483647) return
    const timer = window.setTimeout(
      () => setExpired(true),
      Math.max(0, remaining)
    )
    return () => window.clearTimeout(timer)
  }, [preview, ends, now, receivedAt])
  return !preview && (expired || ends <= now)
}
