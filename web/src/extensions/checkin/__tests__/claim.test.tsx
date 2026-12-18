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
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { CheckinSummary } from '@/features/dashboard/components/overview/checkin-summary'
import { api } from '@/lib/api'
import { createAppQueryClient } from '@/lib/query-client'
import { useAuthStore } from '@/stores/auth-store'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { CheckinPage } from '../index'
import { checkinDashboard } from './fixtures'

let client: QueryClient
const initialConfig = useSystemConfigStore.getState()

beforeEach(() => {
  localStorage.clear()
  useAuthStore.getState().auth.setUser({ id: 7, username: 'alice', role: 1 })
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
  client = createAppQueryClient()
  client.setDefaultOptions({
    queries: { retry: false, gcTime: 0, staleTime: Infinity },
    mutations: { retry: false },
  })
  client.setQueryData(['status'], {
    extension_features: { checkin: true },
    turnstile_site_key: 'test-site-key',
  })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: checkinDashboard },
  })
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { quota_awarded: 5000, checkin_date: '2026-11-12' },
    },
  })
  vi.spyOn(toast, 'error').mockImplementation(() => 'error-toast')
  vi.spyOn(toast, 'success').mockImplementation(() => 'success-toast')
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})

afterEach(async () => {
  cleanup()
  client.clear()
  useAuthStore.getState().auth.reset()
  useSystemConfigStore.setState(initialConfig)
  delete window.turnstile
  vi.restoreAllMocks()
  await i18next.changeLanguage('en')
  localStorage.clear()
})

async function renderCheckin(
  component: () => React.JSX.Element | null = CheckinPage
) {
  const root = createRootRoute()
  const checkinRoute = createRoute({
    getParentRoute: () => root,
    path: '/checkin',
    component,
  })
  const walletRoute = createRoute({
    getParentRoute: () => root,
    path: '/wallet',
    component: () => <h1>Wallet</h1>,
  })
  const router = createRouter({
    routeTree: root.addChildren([checkinRoute, walletRoute]),
    history: createMemoryHistory({ initialEntries: ['/checkin'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return router
}

test.each([CheckinPage, CheckinSummary])(
  'daily activity progress gates the claim until refreshed in %s',
  async (component) => {
    const user = userEvent.setup()
    const rules = {
      ...checkinDashboard.rules,
      activity: {
        ...checkinDashboard.rules.activity,
        enabled: true,
        spend: true,
      },
    }
    vi.mocked(api.get).mockResolvedValue({
      data: {
        success: true,
        data: {
          ...checkinDashboard,
          rules,
          activity: { requests: 7, spend_quota: 60000, met: false },
          claimable: false,
          claim_reason: 'Daily activity requirement has not been met',
        },
      },
    })
    await renderCheckin(component)
    const claim = await screen.findByRole('button', { name: 'Check in now' })
    expect(claim).toBeDisabled()
    expect(screen.getByText('Meet either requirement')).toBeVisible()
    expect(
      screen.getByRole('progressbar', { name: 'Daily valid requests' })
    ).toHaveAttribute('aria-valuenow', '35')
    expect(
      screen.getByRole('progressbar', { name: 'Daily eligible spend' })
    ).toHaveAttribute('aria-valuenow', '24')
    vi.mocked(api.get).mockResolvedValue({
      data: {
        success: true,
        data: {
          ...checkinDashboard,
          rules,
          activity: { requests: 8, spend_quota: 250000, met: true },
        },
      },
    })
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(claim).toBeEnabled())
    expect(api.post).not.toHaveBeenCalled()
  }
)

test('overview lets the user cancel or confirm the daily reward before submitting', async () => {
  const user = userEvent.setup()
  await renderCheckin(CheckinSummary)
  const claim = await screen.findByRole('button', { name: 'Check in now' })
  await user.click(claim)
  const dialog = await screen.findByRole('alertdialog', {
    name: 'Daily Check-in',
  })
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(api.post).not.toHaveBeenCalled()
  await user.click(claim)
  await user.click(await screen.findByRole('button', { name: 'Confirm' }))
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1))
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
})

test('the overview confirmation waits for the configured security check and resets on cancel', async () => {
  const user = userEvent.setup()
  let callbacks: Record<string, unknown> = {}
  window.turnstile = {
    render: vi.fn((_element, options) => {
      callbacks = options
      return 'test-widget'
    }),
    remove: vi.fn(),
  }
  vi.mocked(api.get).mockResolvedValue({
    data: {
      success: true,
      data: { ...checkinDashboard, verification_required: true },
    },
  })
  await renderCheckin(CheckinSummary)
  const claim = await screen.findByRole('button', { name: 'Check in now' })
  await user.click(claim)
  const confirm = await screen.findByRole('button', { name: 'Confirm' })
  expect(confirm).toBeDisabled()
  act(() => (callbacks.callback as (value: string) => void)('test'))
  expect(confirm).toBeEnabled()
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  await user.click(claim)
  expect(await screen.findByRole('button', { name: 'Confirm' })).toBeDisabled()
  expect(api.post).not.toHaveBeenCalled()
})

test('overview opens the monthly calendar in place and can return to today from history', async () => {
  const user = userEvent.setup()
  vi.mocked(api.get).mockImplementation(async (_url, config) => {
    const month = (config?.params as { month?: string } | undefined)?.month
    return {
      data: {
        success: true,
        data: month
          ? { ...checkinDashboard, month, records: [] }
          : checkinDashboard,
      },
    }
  })
  await renderCheckin(CheckinSummary)
  await user.click(
    await screen.findByRole('button', { name: 'Check-in calendar' })
  )
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Check-in calendar' })
  )
  expect(
    dialog.getByRole('gridcell', {
      name: 'Check-in on November 11, 2026: $0.01',
    })
  ).toBeVisible()
  expect(
    dialog.getByRole('gridcell', { name: /November 10, 2026.*Missed check-in/ })
  ).toBeVisible()
  expect(
    dialog.getByRole('gridcell', { name: 'November 12, 2026' })
  ).toHaveAttribute('aria-current', 'date')
  expect(
    dialog.getByRole('gridcell', { name: 'December 1, 2026' })
  ).toHaveTextContent('Dec 1')
  expect(dialog.getByRole('button', { name: 'Next month' })).toBeDisabled()
  await user.click(dialog.getByRole('button', { name: 'Previous month' }))
  expect(await dialog.findByText('October 2026')).toBeVisible()
  await user.click(dialog.getByRole('button', { name: 'Today' }))
  expect(await dialog.findByText('November 2026')).toBeVisible()
  await user.keyboard('{Escape}')
  expect(
    await screen.findByRole('button', { name: 'Check in now' })
  ).toBeEnabled()
  expect(api.post).not.toHaveBeenCalled()
})

test('a disabled check-in feature shows a closed state without exposing a claim button', async () => {
  vi.mocked(api.get).mockResolvedValue({
    data: { success: true, data: { ...checkinDashboard, enabled: false } },
  })
  await renderCheckin()
  expect(
    await screen.findByText('Check-in is currently unavailable')
  ).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Check in now' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('grid', { name: 'Reward calendar' })
  ).not.toBeInTheDocument()
  expect(api.post).not.toHaveBeenCalled()
})

test('the personal summary shows the fixed reward and stays above history with the calendar', async () => {
  const user = userEvent.setup()
  await renderCheckin()
  const summary = await screen.findByRole('region', { name: 'alice' })
  const calendar = screen.getByRole('region', { name: 'Check-in calendar' })
  const history = screen.getByRole('region', { name: 'My check-in history' })
  expect(summary.parentElement).toHaveClass('grid', '@3xl/checkin:grid-cols-2')
  expect(summary.parentElement).toContainElement(calendar)
  expect(summary.parentElement).not.toContainElement(history)
  expect(calendar).toHaveClass('order-last', '@3xl/checkin:order-first')
  expect(within(summary).getByLabelText('Fixed reward')).toHaveTextContent(
    '$0.01'
  )
  expect(within(summary).getByLabelText('Total earned')).toHaveTextContent(
    '$0.02'
  )
  expect(
    within(history).getByRole('row', { name: /Nov 11, 2026/ })
  ).toHaveTextContent('+$0.01')
  expect(
    within(calendar).getByRole('gridcell', { current: 'date' })
  ).toHaveAccessibleName('November 12, 2026')
  await user.click(screen.getByRole('button', { name: 'Check-in rules' }))
  const rules = screen.getByRole('dialog', { name: 'Check-in rules' })
  expect(within(rules).getByText('Fixed reward')).toBeVisible()
  expect(within(rules).queryByText('Random')).not.toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('admins page through site check-ins independently of their own calendar', async () => {
  const user = userEvent.setup()
  useAuthStore.getState().auth.setUser({ id: 7, username: 'alice', role: 10 })
  vi.mocked(api.get).mockImplementation(async (url, config) => {
    if (!String(url).endsWith('/site-history')) {
      return { data: { success: true, data: checkinDashboard } }
    }
    const page = (config?.params as { p: number } | undefined)?.p
    const record = {
      id: 12,
      user_id: 8,
      username: page === 1 ? 'bob' : 'carol',
      checkin_date: '2026-10-15',
      created_at: 1792065600,
      quota_awarded: 5000,
    }
    return { data: { success: true, data: { items: [record], total: 11 } } }
  })
  await renderCheckin()
  const history = within(
    await screen.findByRole('region', { name: 'All check-in records' })
  )
  expect(await history.findByText('bob')).toBeVisible()
  expect(history.getByText('#8')).toBeVisible()
  await user.click(history.getByRole('button', { name: 'Go to next page' }))
  expect(await history.findByText('carol')).toBeVisible()
  expect(api.get).toHaveBeenCalledWith('/api/extensions/checkin/site-history', {
    params: { p: 2, page_size: 10 },
  })
  act(() => {
    useAuthStore.getState().auth.setUser({ id: 7, username: 'alice', role: 1 })
  })
  expect(screen.queryByText('carol')).not.toBeInTheDocument()
  expect(
    screen.getByRole('region', { name: 'My check-in history' })
  ).toBeVisible()
})

test('the monthly history pages through the actual wallet credits', async () => {
  const user = userEvent.setup()
  const records = ['11', '10', '09', '08', '07', '06'].map((day) => ({
    checkin_date: `2026-11-${day}`,
    quota_awarded: 5_000,
  }))
  const data = {
    ...checkinDashboard,
    records,
    stats: {
      month_checkins: 6,
      total_checkins: 6,
      month_quota: 30_000,
      total_quota: 30_000,
    },
  }
  vi.mocked(api.get).mockResolvedValue({ data: { success: true, data } })
  await renderCheckin()
  const history = within(
    await screen.findByRole('region', { name: 'My check-in history' })
  )
  expect(history.getByText('Nov 11, 2026')).toBeVisible()
  expect(history.queryByText('Nov 6, 2026')).not.toBeInTheDocument()
  await user.click(history.getByRole('button', { name: 'Go to next page' }))
  expect(history.getByRole('row', { name: /Nov 6, 2026/ })).toHaveTextContent(
    '+$0.01'
  )
  expect(history.queryByText('Nov 11, 2026')).not.toBeInTheDocument()
  await user.click(history.getByRole('button', { name: 'Go to previous page' }))
  expect(history.getByText('Nov 11, 2026')).toBeVisible()
})

test('random check-in hides the range and shows the credited amount after claiming', async () => {
  const user = userEvent.setup()
  const data = {
    ...checkinDashboard,
    rules: {
      ...checkinDashboard.rules,
      reward_mode: 'random',
      reward_max_quota: 25_000,
    },
  }
  vi.mocked(api.get).mockResolvedValue({ data: { success: true, data } })
  const reward = { checkin_date: data.today, quota_awarded: 12_345 }
  vi.mocked(api.post).mockImplementation(async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        success: true,
        data: {
          ...data,
          claimable: false,
          claim_reason: 'Already checked in today',
          checked_in_today: true,
          records: [reward, ...data.records],
          stats: {
            month_checkins: 2,
            total_checkins: 3,
            month_quota: 17_345,
            total_quota: 22_345,
          },
        },
      },
    })
    return { data: { success: true, data: reward } }
  })
  await renderCheckin()
  const banner = await screen.findByLabelText("Today's reward")
  expect(banner).not.toHaveTextContent(/\d/)
  expect(within(banner).getByText('Random reward')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Check in now' }))
  expect(
    await screen.findByRole('button', { name: 'Checked in' })
  ).toBeDisabled()
  expect(screen.getByLabelText("Today's reward")).toHaveTextContent('+$0.02469')
  expect(screen.getByLabelText('Check-ins this month')).toHaveTextContent('2')
  expect(
    screen.getByRole('gridcell', { current: 'date' })
  ).toHaveAccessibleName('Check-in on November 12, 2026: $0.02469')
  const history = screen.getByRole('region', { name: 'My check-in history' })
  expect(
    within(history).getByRole('row', { name: /Nov 12, 2026/ })
  ).toHaveTextContent('+$0.02469')
  expect(api.post).toHaveBeenCalledTimes(1)
})

test('insufficient verified recharge explains the missing amount and links to the wallet', async () => {
  vi.mocked(api.get).mockResolvedValue({
    data: {
      success: true,
      data: {
        ...checkinDashboard,
        claimable: false,
        claim_reason: 'Recharge requirement has not been met',
        eligibility: {
          ...checkinDashboard.eligibility,
          eligible: false,
          qualified_amount: '20',
          remaining_amount: '30',
        },
      },
    },
  })
  const user = userEvent.setup()
  const router = await renderCheckin()
  expect(
    await screen.findByRole('button', { name: 'Check in now' })
  ).toBeDisabled()
  expect(
    screen.getByText('Recharge requirement has not been met')
  ).toHaveAttribute('role', 'status')
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40')
  expect(
    screen.getByText('Recharge CN¥30.00 more to reach the check-in threshold.')
  ).toBeVisible()
  await user.click(screen.getByRole('link', { name: 'Go to wallet' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/wallet'))
  expect(api.post).not.toHaveBeenCalled()
})

test('the calendar uses the server month and prevents navigating beyond its current month', async () => {
  const user = userEvent.setup()
  vi.mocked(api.get).mockImplementation(async (_url, config) => {
    const month = (config?.params as { month?: string } | undefined)?.month
    return {
      data: {
        success: true,
        data: month
          ? {
              ...checkinDashboard,
              month,
              records: [],
              stats: {
                ...checkinDashboard.stats,
                month_checkins: 0,
                month_quota: 0,
              },
            }
          : checkinDashboard,
      },
    }
  })
  await renderCheckin()
  expect(await screen.findByText('November 2026')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Next month' })).toHaveAttribute(
    'aria-disabled',
    'true'
  )
  expect(
    screen.getByRole('gridcell', {
      name: 'Check-in on November 11, 2026: $0.01',
    })
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Previous month' }))
  expect(await screen.findByText('October 2026')).toBeVisible()
  expect(api.get).toHaveBeenCalledWith('/api/extensions/checkin/dashboard', {
    params: { month: '2026-10' },
  })
  expect(screen.getByRole('button', { name: 'Next month' })).toBeEnabled()
  expect(screen.getByText('No check-in records found')).toBeVisible()
  expect(screen.getByLabelText('Check-ins this month')).toHaveTextContent('1')
  expect(screen.getByRole('button', { name: 'Check in now' })).toBeEnabled()
  await user.click(screen.getByRole('button', { name: 'Today' }))
  expect(await screen.findByText('November 2026')).toBeVisible()
  expect(screen.getByRole('row', { name: /Nov 11, 2026/ })).toBeVisible()
})

test('a duplicate claim refreshes the server state without reporting a second reward', async () => {
  const user = userEvent.setup()
  vi.mocked(api.post).mockImplementation(async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        success: true,
        data: {
          ...checkinDashboard,
          checked_in_today: true,
          claimable: false,
          claim_reason: 'Already checked in today',
        },
      },
    })
    return { data: { success: false, message: 'Already checked in today' } }
  })
  await renderCheckin()
  await user.click(await screen.findByRole('button', { name: 'Check in now' }))
  expect(
    await screen.findByRole('button', { name: 'Checked in' })
  ).toBeDisabled()
  expect(screen.getByText('Already checked in today')).toHaveAttribute(
    'role',
    'status'
  )
  expect(toast.success).not.toHaveBeenCalled()
  expect(toast.error).toHaveBeenCalled()
  expect(api.post).toHaveBeenCalledExactlyOnceWith(
    '/api/extensions/checkin/claim',
    undefined,
    { params: undefined }
  )
})

test('human verification requires an explicit valid token and expires again after a failed claim', async () => {
  const user = userEvent.setup()
  let callbacks: Record<string, unknown> = {}
  window.turnstile = {
    render: vi.fn((_element, options) => {
      callbacks = options
      return 'test-widget'
    }),
    remove: vi.fn(),
  }
  vi.mocked(api.get).mockResolvedValue({
    data: {
      success: true,
      data: { ...checkinDashboard, verification_required: true },
    },
  })
  vi.mocked(api.post).mockResolvedValue({
    data: { success: false, message: 'Check-in is temporarily unavailable' },
  })
  await renderCheckin()
  await user.click(await screen.findByRole('button', { name: 'Check in now' }))
  const dialog = await screen.findByRole('dialog', { name: 'Security Check' })
  const submit = within(dialog).getByRole('button', {
    name: 'Verify and check in',
  })
  expect(submit).toBeDisabled()
  act(() => (callbacks.callback as (value: string) => void)('temporary-token'))
  expect(submit).toBeEnabled()
  expect(api.post).not.toHaveBeenCalled()
  act(() => (callbacks['expired-callback'] as () => void)())
  expect(submit).toBeDisabled()
  act(() => (callbacks.callback as (value: string) => void)('error-token'))
  act(() => (callbacks['error-callback'] as () => void)())
  expect(submit).toBeDisabled()
  act(() => (callbacks.callback as (value: string) => void)('valid-token'))
  await user.click(submit)
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledExactlyOnceWith(
      '/api/extensions/checkin/claim',
      undefined,
      { params: { turnstile: 'valid-token' } }
    )
  )
  await waitFor(() => expect(submit).toBeDisabled())
  expect(dialog).toBeVisible()
  expect(toast.success).not.toHaveBeenCalled()
  await user.click(
    within(dialog).getByRole('button', { name: 'Retry verification' })
  )
  expect(submit).toBeDisabled()
})

test('changing accounts closes an old verification challenge and does not retain reward history', async () => {
  const user = userEvent.setup()
  window.turnstile = { render: vi.fn(() => 'test-widget'), remove: vi.fn() }
  vi.mocked(api.get).mockResolvedValue({
    data: {
      success: true,
      data: { ...checkinDashboard, verification_required: true },
    },
  })
  await renderCheckin()
  await user.click(await screen.findByRole('button', { name: 'Check in now' }))
  expect(
    await screen.findByRole('dialog', { name: 'Security Check' })
  ).toBeVisible()
  vi.mocked(api.get).mockResolvedValue({
    data: {
      success: true,
      data: {
        ...checkinDashboard,
        records: [],
        claimable: false,
        eligibility: { ...checkinDashboard.eligibility, eligible: false },
      },
    },
  })
  act(() =>
    useAuthStore.getState().auth.setUser({ id: 8, username: 'bob', role: 1 })
  )
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Security Check' })
    ).not.toBeInTheDocument()
  )
  expect(
    screen.queryByRole('gridcell', {
      name: 'Check-in on November 11, 2026: $0.01',
    })
  ).not.toBeInTheDocument()
  expect(
    await screen.findByRole('button', { name: 'Check in now' })
  ).toBeDisabled()
  expect(api.post).not.toHaveBeenCalled()
})

test('a zero recharge threshold explains that qualification has no expiry and omits recharge requirements', async () => {
  const user = userEvent.setup()
  vi.mocked(api.get).mockResolvedValue({
    data: {
      success: true,
      data: {
        ...checkinDashboard,
        rules: {
          ...checkinDashboard.rules,
          threshold_amount: '0',
          eligibility_days: 30,
          renew_on_recharge: true,
        },
        eligibility: {
          ...checkinDashboard.eligibility,
          expires_at: 0,
          qualified_amount: '0',
          remaining_amount: '0',
        },
      },
    },
  })
  await renderCheckin()
  expect(
    await screen.findByRole('button', { name: 'Check in now' })
  ).toBeEnabled()
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Check-in rules' }))
  expect(
    screen.getByText(
      'A zero recharge threshold removes recharge and qualification expiry requirements. Other checks still apply.'
    )
  ).toBeVisible()
  expect(screen.getAllByText('No recharge required').length).toBeGreaterThan(0)
  expect(screen.queryByText('Qualification duration')).not.toBeInTheDocument()
  expect(screen.queryByText('Eligible recharge period')).not.toBeInTheDocument()
  expect(
    screen.queryByText(
      'A new qualifying recharge renews the qualification period.'
    )
  ).not.toBeInTheDocument()
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  expect(api.post).not.toHaveBeenCalled()
})
