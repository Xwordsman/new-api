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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { OrderList } from '../order-list'

function renderOrders(day = '') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <OrderList day={day} onResetDay={() => undefined} />
    </QueryClientProvider>
  )
}

const paidOrder = {
  id: 12,
  trade_no: 'topup-12',
  source: 'topup',
  user_id: 7,
  username: 'alice',
  provider: 'epay',
  method: 'alipay',
  time: 1765965600,
  status: 'success',
  amount: '20',
  currency: 'CNY',
  refunded: '0',
  net: '20',
  quota: 10000000,
}

test.each([true, false])(
  'order filters and rows share the log table surface and shaded header when empty is %s',
  async (empty) => {
    const items = empty ? [] : [paidOrder]
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        success: true,
        data: { items, total: items.length, revenue: empty ? '0' : '20' },
      },
    })
    renderOrders()

    const content = await screen.findByText(
      empty ? 'No orders found' : 'topup-12'
    )
    const table = screen.getByRole('table')
    const surface = screen
      .getByLabelText('Order number or ID')
      .closest('[data-slot="card"]')
    expect(surface).toHaveClass('bg-card')
    expect(surface).toContainElement(table)
    expect(table).toContainElement(content)
    const header = within(table).getByRole('columnheader', { name: 'Order ID' })
    expect(header.closest('thead')).toHaveClass(
      'sticky',
      '[background-color:var(--table-header)]'
    )
  }
)

test('paging through orders keeps the header and opens details for the selected row', async () => {
  const user = userEvent.setup()
  const nextOrder = { ...paidOrder, id: 13, trade_no: 'topup-13' }
  const get = vi.spyOn(api, 'get')
  for (const order of [paidOrder, nextOrder]) {
    get.mockResolvedValueOnce({
      data: {
        success: true,
        data: { items: [order], total: 21, revenue: '420' },
      },
    })
  }
  renderOrders()
  await user.click(
    await screen.findByRole('button', { name: 'Go to next page' })
  )
  expect(await screen.findByText('topup-13')).toBeVisible()
  expect(get).toHaveBeenLastCalledWith('/api/user/orders', {
    params: expect.objectContaining({ p: 2, page_size: 20 }),
  })
  expect(screen.getByRole('columnheader', { name: 'Order ID' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Details' }))
  const details = await screen.findByRole('dialog', { name: 'Order details' })
  expect(within(details).getByText('topup-13')).toBeVisible()
})

test('order users use the usage-log avatar and open the user card', async () => {
  const get = vi.spyOn(api, 'get')
  get.mockResolvedValueOnce({
    data: {
      success: true,
      data: { items: [paidOrder], total: 1, revenue: '20' },
    },
  })
  get.mockResolvedValueOnce({
    data: {
      success: true,
      data: {
        id: 7,
        username: 'alice',
        quota: 10000000,
        used_quota: 2500000,
        request_count: 18,
        group: 'default',
      },
    },
  })

  renderOrders()
  const userButton = await screen.findByRole('button', { name: 'alice' })
  const avatar = within(userButton).getByText('A')
  expect(within(userButton).getByText('alice')).toBeVisible()
  await userEvent.click(avatar)

  expect(get).toHaveBeenLastCalledWith('/api/user/7')
  expect(await screen.findByText('User Information')).toBeInTheDocument()
  expect(await screen.findByText('Balance')).toBeInTheDocument()
  expect(await screen.findByText('default')).toBeInTheDocument()
})

test('retry keeps the day selected on the chart and shows an empty result', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({
      data: { success: true, data: { items: [], total: 0, revenue: '0' } },
    })
  renderOrders('2026-12-17')
  expect(await screen.findByText('Failed to load data')).toBeVisible()
  await userEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('No orders found')).toBeVisible()
  expect(get).toHaveBeenLastCalledWith('/api/user/orders', {
    params: expect.objectContaining({
      start: '2026-12-17',
      end: '2026-12-17',
      status: 'paid',
    }),
  })
})

test('changing language updates the displayed net revenue without reloading orders', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValueOnce({
    data: { success: true, data: { items: [], total: 0, revenue: '0' } },
  })
  renderOrders()
  expect(await screen.findByText('¥0')).toBeInTheDocument()
  i18next.addResource('fr', 'translation', 'Net revenue', 'Revenu net')
  try {
    await act(async () => {
      await i18next.changeLanguage('fr')
    })
    expect(screen.getByText('0 ¥')).toBeInTheDocument()
    expect(get).toHaveBeenCalledTimes(1)
  } finally {
    await act(async () => {
      await i18next.changeLanguage('en')
    })
    i18next.removeResourceBundle('fr', 'translation')
  }
})
