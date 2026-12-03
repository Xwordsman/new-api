export type RewardSetting = {
  provider_key: string
  enabled: boolean
  amount_usd: string
  revision: number
  updated_at: number
  updated_by: number
}

export type RewardProvider = RewardSetting & {
  name: string
  slug: string
  custom: boolean
  login_enabled: boolean
  signup_supported: boolean
}

export type RewardRecord = {
  user_id: number
  username: string
  display_name: string
  provider_key: string
  provider_name: string
  amount_usd: string
  state: 'pending' | 'credited' | 'rejected'
  risk_reason: string
  created_at: number
  credited_at: number
  reviewed_at: number
  reviewed_by: number
  review_reason: string
}

export type RecordFilters = {
  state: string
  provider_key: string
  user_id: string
}

export type RecordPage = {
  items: RewardRecord[]
  total: number
  page: number
}
