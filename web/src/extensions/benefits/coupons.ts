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
import type { PastCoupon, Settings, Ticket } from './api'

export type CouponTab = 'ready' | 'active' | 'expired' | 'all'

export function inviteHours(settings: Settings, position: number) {
  if (position === 1) return settings.firstInviteHours
  if (position === 2) return settings.secondInviteHours
  return settings.rules.invite.hours
}

export function totalInviteHours(settings: Settings, referrals: number) {
  const count = Math.min(referrals, settings.maxInvites)
  if (count <= 0) return 0
  if (count === 1) return settings.firstInviteHours
  return (
    settings.firstInviteHours +
    settings.secondInviteHours +
    (count - 2) * settings.rules.invite.hours
  )
}

export function groupCoupons(tickets: Ticket[], clock: number) {
  const reserved: Ticket[] = []
  const ready: Ticket[] = []
  const activated: Ticket[] = []
  const expired: PastCoupon[] = []
  for (const ticket of tickets) {
    if (ticket.state === 'reserved') {
      if (ticket.deadline > clock) reserved.push(ticket)
      continue
    }
    // A coupon can expire between two wallet refreshes.
    const end = ticket.state === 'active' ? ticket.ends : ticket.deadline
    if (end <= clock) expired.push({ ...ticket, state: 'expired' })
    else if (ticket.state === 'ready') ready.push(ticket)
    else activated.push(ticket)
  }
  const active = activated.find((ticket) => ticket.starts <= clock)
  const ends = activated.reduce((end, ticket) => Math.max(end, ticket.ends), 0)
  return { reserved, ready, activated, expired, active, ends }
}

export function duration(seconds: number) {
  const s = Math.max(0, seconds)
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}
