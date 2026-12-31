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
import { getAffiliateCode } from '@/features/wallet/api'
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type { Campaign } from './schema'

export type GroupOffer = {
  name: string
  label: string
  ratio?: number
  factor: number
  until: number
  next?: { starts_at: number; ends_at: number; factor: number }
}
export type EventSettings = {
  revision: number
  events: Campaign[]
  new_year?: boolean
}
export type AdminData = {
  new_year_event?: Campaign
  now: number
  settings: EventSettings
  groups: GroupOffer[]
  store_enabled: boolean
}
export type EventData = Omit<AdminData, 'settings' | 'new_year_event'> & {
  event: Omit<Campaign, 'groups'> & { new_year?: boolean }
  revision: number
}
type Navigation = {
  now: number
  link: Pick<
    Campaign,
    'slug' | 'nav_label' | 'icon' | 'color' | 'ends_at'
  > | null
}
type Envelope<T> = { success: boolean; message: string; data: T }
export const base = '/api/extensions/events'

type NewYearPair = {
  slot: number
  completed: number
  first: boolean
  ready: boolean
  prize: number
  days?: { tokens: number; spent: number; met: boolean }[]
}

export async function getNewYearProgress() {
  const result = await api.get<
    Envelope<{ code: string; pairs: NewYearPair[]; remaining: number }>
  >(`${base}/new-year/progress`)
  const data = requireServerSuccess(result.data).data
  if (data.code) return data
  const affiliate = requireServerSuccess(await getAffiliateCode())
  return { ...data, code: affiliate.data }
}

export async function openPacket(slot: number) {
  const result = await api.post<Envelope<{ prize: number }>>(
    `${base}/new-year/open/${slot}`
  )
  return requireServerSuccess(result.data).data
}

export async function getNavigation() {
  const result = await api.get<Envelope<Navigation>>(`${base}/navigation`, {
    skipErrorHandler: true,
  })
  return requireServerSuccess(result.data).data
}

export async function getEvent(slug?: string) {
  const result = await api.get<Envelope<EventData | null>>(`${base}/page`, {
    params: { slug },
  })
  return requireServerSuccess(result.data).data
}

export async function getSettings() {
  const result = await api.get<Envelope<AdminData>>(`${base}/admin/settings`)
  return requireServerSuccess(result.data).data
}

export async function saveSettings(settings: EventSettings) {
  const result = await api.put<Envelope<AdminData>>(
    `${base}/admin/settings`,
    settings
  )
  return requireServerSuccess(result.data).data
}
