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
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

type Stats = { revenue: string; count: number; users: number; average: string }
type IncomeDay = Stats & { date: string }
type OrderOverview = {
  today: Stats
  yesterday: Stats
  total: Stats
  daily: IncomeDay[]
}
export type Order = {
  id: number
  trade_no: string
  source: 'redemption' | 'topup' | 'subscription'
  user_id: number
  username: string
  provider: string
  method: string
  time: number
  status: string
  amount: string
  currency: string
  refunded: string
  net: string | null
  quota: number | null
}
export type DateRange = { start: string; end: string }
export type Filters = DateRange & {
  order: string
  user: string
  method: string
  status: string
  min: string
  max: string
}
type Envelope<T> = { success: boolean; message: string; data: T }
type OrderPage = { items: Order[]; total: number; revenue: string }
export const ordersKey = ['admin-orders'] as const

export async function getOrderOverview(params: DateRange) {
  const response = await api.get<Envelope<OrderOverview>>(
    '/api/user/orders/overview',
    { params }
  )
  return requireServerSuccess(response.data).data
}
export async function getOrders(
  params: Filters & { p: number; page_size: number }
) {
  const response = await api.get<Envelope<OrderPage>>('/api/user/orders', {
    params,
  })
  return requireServerSuccess(response.data).data
}
