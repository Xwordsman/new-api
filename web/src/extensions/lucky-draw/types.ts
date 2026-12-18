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
export type Prize = {
  id: string
  name: string
  kind: 'credit' | 'none'
  quota: number
  weight: number
  stock: number
  color: string
}

export type PublicPrize = Pick<
  Prize,
  'id' | 'name' | 'kind' | 'quota' | 'color'
>

export type DrawOption = {
  count: number
  reason: string
  bonus_quota: number
  bonus_limited: boolean
}

export type DrawSettings = {
  multi: {
    enabled: boolean
    bonus_enabled: boolean
    user_daily_quota: number
    site_daily_quota: number
    tiers: {
      count: number
      enabled: boolean
      weight: number
      bonus_quota: number
    }[]
  }
  version: number
  enabled: boolean
  cutover_at: number
  threshold_amount: string
  currency: 'CNY' | 'USD'
  recharge_mode: 'lifetime' | 'spend'
  lookback_days: number
  include_subscriptions: boolean
  eligibility_days: number
  renew_on_recharge: boolean
  daily_attempts: number
  timezone: string
  starts_at: number
  ends_at: number
  allowed_groups: string
  daily_budget_quota: number
  total_budget_quota: number
  user_cap_quota: number
  follow_registration_risk: boolean
  require_turnstile: boolean
  show_winners: boolean
  prizes: Prize[]
}

export type DrawAccount = {
  user_id: number
  state: 'active' | 'paused'
  reason: string
  updated_by: number
  updated_at: number
  attempts: number
  next_reset_at: number
  manual_chances: number
  spent_chances: number
  remaining_chances: number
  total_draws: number
  total_quota: number
}
export type DrawRecord = {
  draw_count: number
  bonus_quota: number
  bonus_eligible: boolean
  items?: Pick<Prize, 'id' | 'name' | 'quota'>[]
  id: number
  user_id: number
  request_key: string
  prize_id: string
  prize_name: string
  quota_awarded: number
  created_at: number
  settings_version: number
}
export type HistoryRow = Omit<
  DrawRecord,
  'request_key' | 'settings_version' | 'prize_id'
> & { username?: string }

export type DrawResult = {
  record: DrawRecord
  prizes: PublicPrize[]
  replay: boolean
}
export type DrawDashboard = {
  rules: Omit<DrawSettings, 'prizes' | 'multi'> & { prizes: PublicPrize[] }
  options: DrawOption[] | null
  account: DrawAccount
  qualified_amount: string
  available_principal?: string
  remaining_amount: string
  expires_at: number
  remaining_attempts: number
  reason: string
  drawable: boolean
  verification_required: boolean
}
export type DrawAudit = {
  id: number
  actor_id: number
  user_id: number
  action: string
  detail: string
  created_at: number
}
export type DrawSummary = {
  multi: {
    batches: number
    eligible: number
    hits: number
    bonus_quota: number
  }
  pool: { daily_quota: number; total_quota: number; total_draws: number }
  stock: { prize_id: string; awarded: number }[]
}
export type Winner = {
  draw_count: number
  id: number
  participant: string
  prize_name: string
  quota_awarded: number
  created_at: number
}

export type ChancePayment = {
  mode: 'spend' | 'lifetime' | ''
  matched_amount: string
  payment_id: number
  user_id: number
  trade_no: string
  included: boolean
  threshold_amount: string
  currency: 'CNY' | 'USD'
  net_amount: string
  settings_version: number
  created_at: number
  updated_at: number
}
export type ChanceAdjustment = {
  id: number
  user_id: number
  delta: number
  reason: string
  actor_id: number
  created_at: number
}
