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
import { formatUSDAmount } from '@/lib/currency'
import { requireServerSuccess } from '@/lib/server-error-message'

export const kinds = ['daily', 'invite', 'payment', 'spend'] as const
export type Kind = (typeof kinds)[number]
export type Rule = {
  enabled: boolean
  hours: number
  ratio: number
  cap: number
}
export type Settings = {
  version: number
  enabled: boolean
  paused: boolean
  issuing: boolean
  trial: boolean
  amount: number
  days: number
  budget: number
  invitedOnly: boolean
  allowTrial: boolean
  rules: Record<Kind, Rule>
  group: string
  claimDays: number
  qualification: 'usage' | 'either' | 'payment'
  maxInvites: number
  firstInviteHours: number
  secondInviteHours: number
  firstPayment: number
  spend: number
  concurrency: number
  rpm: number
  dailyCap: number
  inviteBudget: number
  costRatio: number
  qqName: string
  qqNumber: string
  qqLink: string
  qr: string
}
export type AdminData = {
  settings: Settings
  groups: { name: string; models: string[] }[]
  stats: Record<
    | 'Invited'
    | 'Qualified'
    | 'Paid'
    | 'Retained'
    | 'Claimed'
    | 'Activated'
    | 'Original',
    number
  >
  unit: number
}
export type Offer = {
  enabled: boolean
  now: number
  campaign: Settings
  trialFull: boolean
  inviteFull: boolean
  unit: number
}
export type Ticket = {
  id: number
  kind: Kind
  ratio: number
  hours: number
  limit: number
  used: number
  route: string
  models: string[]
  state: 'reserved' | 'ready' | 'active'
  claimedAt: number
  deadline: number
  starts: number
  ends: number
}
export type PastCoupon = Pick<
  Ticket,
  'id' | 'kind' | 'hours' | 'ratio' | 'claimedAt' | 'limit' | 'used'
> & { state: 'expired' | 'used' | 'revoked' }
type ReportCoupon = Pick<Ticket, 'id' | 'kind' | 'ratio'> & {
  owner: number
  username: string
}
export type ClaimRow = ReportCoupon &
  Pick<Ticket, 'hours' | 'claimedAt' | 'limit' | 'used'> & {
    friend: number
    state: 'ready' | 'queued' | 'active' | PastCoupon['state']
  }
export type UsageRow = ReportCoupon & {
  requestId: string
  state: 'settled' | 'reserved' | 'refunded'
  started: number
  original: number
  charged: number
}
export type CouponReport = {
  total: number
  users: number
  consumed: number
} & (
  | { activated: number; items: ClaimRow[] }
  | { settled: number; original: number; charged: number; items: UsageRow[] }
)
export type ReportView = 'claims' | 'usage'
export type ReportFilters = {
  days: string
  kind: string
  state: string
  search: string
}
export type Wallet = {
  aff: string
  invited: number
  qualified: number
  todayInvites?: { hours: number; ratio: number; state: string }[]
  daily: boolean
  tickets: Ticket[] | null
  expiredCount?: number
  historyCount?: number
  clock: number
  now: number
  canClaim: boolean
  newcomer: boolean
  claimed: boolean
  remaining: number
  expires: number
  trialState: string
}
export type Action = {
  action: 'daily' | 'trial' | 'claim' | 'activate'
  id?: number
}
type Envelope<T> = { success: boolean; message: string; data: T }
const base = '/api/extensions/benefits'

async function read<T>(path: string) {
  const response = await api.get<Envelope<T>>(base + path)
  return requireServerSuccess(response.data).data
}
export const getOffer = () => read<Offer | { enabled: false }>('/public')
export const getSettings = () => read<AdminData>('/settings')
export function getCouponReport(
  view: ReportView,
  filters: ReportFilters,
  page: number,
  size: number
) {
  const { days, kind, state, search } = filters
  const query = new URLSearchParams({ page: String(page), size: String(size) })
  if (days) query.set('days', days)
  if (kind) query.set('kind', kind)
  if (state) query.set('state', state)
  if (/^#[1-9]\d*$/.test(search)) query.set('ticket', search.slice(1))
  else if (search) query.set('user', search)
  return read<CouponReport>(`/admin/${view}?${query}`)
}
export function getCouponHistory(filter: 'expired' | 'all', before: number) {
  return read<PastCoupon[]>(`/history?filter=${filter}&before=${before}`)
}
export async function getWallet() {
  const wallet = await read<Wallet>('/me')
  if (wallet.aff) return wallet
  try {
    const affiliate = requireServerSuccess(await getAffiliateCode())
    return { ...wallet, aff: affiliate.data ?? '' }
  } catch {
    // A referral outage should leave check-in and claimed coupons available.
    return wallet
  }
}
export async function claim(input: Action) {
  requireServerSuccess(
    (await api.post<Envelope<boolean>>(`${base}/claim`, input)).data
  )
}
export async function save(input: Settings) {
  requireServerSuccess(
    (await api.put<Envelope<boolean>>(`${base}/settings`, input)).data
  )
}
export function usd(amount: number) {
  return formatUSDAmount(amount, { digitsSmall: 6, abbreviate: false })
}
