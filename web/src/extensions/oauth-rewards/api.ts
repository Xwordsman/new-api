import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type {
  RecordFilters,
  RecordPage,
  RewardProvider,
  RewardSetting,
} from './types'

type Envelope<T> = { success: boolean; message: string; data: T }
const base = '/api/extensions/oauth-rewards/admin'
export const REWARD_QUERY_KEY = ['oauth-rewards'] as const

export async function getRewardProviders(): Promise<RewardProvider[]> {
  return requireServerSuccess(
    (await api.get<Envelope<RewardProvider[]>>(`${base}/providers`)).data
  ).data
}

export async function saveRewardSetting(
  input: Pick<
    RewardSetting,
    'provider_key' | 'enabled' | 'amount_usd' | 'revision'
  >
): Promise<RewardSetting> {
  return requireServerSuccess(
    (await api.put<Envelope<RewardSetting>>(`${base}/settings`, input)).data
  ).data
}

export async function getRewardRecords(
  filters: RecordFilters,
  page: number
): Promise<RecordPage> {
  return requireServerSuccess(
    (
      await api.get<Envelope<RecordPage>>(`${base}/records`, {
        params: { ...filters, page },
      })
    ).data
  ).data
}

export async function reviewReward(input: {
  user_id: number
  approve: boolean
  reason: string
}): Promise<void> {
  requireServerSuccess(
    (await api.post<Envelope<null>>(`${base}/review`, input)).data
  )
}
