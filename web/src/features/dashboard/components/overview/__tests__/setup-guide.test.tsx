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
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import type { QuotaDataItem } from '../../../types'
import { OverviewDashboard } from '../overview-dashboard'

const storageKey = 'dashboard_overview_setup_guide_expanded'
let client: QueryClient
let keyLookupError: Error | null
let usageRows: QuotaDataItem[]
let usageError: boolean
let userStatsError: boolean

beforeEach(() => {
  window.localStorage.clear()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'dashboard-user',
    role: 1,
    quota: 1000000,
    used_quota: 1000,
    request_count: 1,
  })
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  keyLookupError = null
  usageRows = []
  usageError = false
  userStatsError = false
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    switch (url) {
      case '/api/token/?p=1&size=10':
        if (keyLookupError) throw keyLookupError
        return {
          data: {
            success: true,
            data: {
              items: [{ id: 1, name: 'App key', key: 'masked', status: 1 }],
            },
          },
        }
      case '/api/status':
        return {
          data: {
            data: {
              api_info_enabled: false,
              log_max_range_days: 30,
              announcements_enabled: false,
              faq_enabled: false,
              uptime_kuma_enabled: false,
            },
          },
        }
      case '/api/user/models':
        return { data: { success: true, data: ['gpt-4o-mini'] } }
      case '/api/user/self':
        return {
          data: { success: true, data: useAuthStore.getState().auth.user },
        }
      case '/api/data/perf-metrics/summary':
        return { data: { success: true, data: { models: [] } } }
      case '/api/data':
      case '/api/data/users':
      case '/api/data/flow': {
        if (!config?.params) throw new Error('Expected dashboard time range')
        const { start_timestamp, end_timestamp, username } = config.params as {
          start_timestamp: number
          end_timestamp: number
          username?: string
        }
        if (username) throw new Error('Unexpected username filter')
        const now = Math.floor(Date.now() / 3600000) * 3600
        const rows = [
          { created_at: now, username: 'alice', quota: 600000, count: 600 },
          {
            created_at: now - 3600,
            username: 'alice',
            quota: 400000,
            count: 100,
          },
          { created_at: now, username: 'bob', quota: 500000, count: 740 },
          {
            created_at: now - 48 * 3600,
            username: 'carol',
            quota: 50000,
            count: 20,
          },
        ].filter(
          (row) =>
            row.created_at >= start_timestamp && row.created_at <= end_timestamp
        )
        if (url === '/api/data/users') {
          return { data: { success: !userStatsError, data: rows } }
        }
        if (url === '/api/data/flow') {
          return {
            data: {
              success: true,
              data: rows.map((row) => ({
                ...row,
                use_group: 'Pro group',
                channel_id: 17,
                channel_name: 'West',
              })),
            },
          }
        }
        return {
          data: {
            success: true,
            data: rows.map(({ created_at, quota, count }) => ({
              created_at,
              quota,
              count,
              model_name: 'site-model',
              token_used: count * 100,
            })),
          },
        }
      }
      case '/api/data/flow/self':
        return { data: { success: true, data: [] } }
      case '/api/data/self':
        if (usageError) {
          return { data: { success: false, message: 'Unavailable' } }
        }
        return { data: { success: true, data: usageRows } }
      default:
        throw new Error(`Unexpected dashboard request: ${url}`)
    }
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  window.localStorage.clear()
})

async function renderOverview() {
  const router = createRouter({
    routeTree: createRootRoute({ component: OverviewDashboard }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

describe('overview dashboard', () => {
  it.each([10, 100])(
    'shows site totals, rankings and unfiltered log links for role %i',
    async (role) => {
      const user = userEvent.setup()
      useAuthStore
        .getState()
        .auth.setUser({ id: 1, username: 'operator', role })
      await renderOverview()
      expect(
        await screen.findByRole('heading', { name: 'Site overview' })
      ).toBeVisible()
      const summary = within(
        screen.getByRole('region', { name: 'Usage at a glance' })
      )
      expect(await summary.findByText('1,440')).toBeVisible()
      expect(summary.getByText('Active users')).toBeVisible()
      expect(await summary.findByText('2')).toBeVisible()
      expect(summary.getByText('Spend per active user · $1.5')).toBeVisible()
      expect(summary.queryByText('Credit remaining')).not.toBeInTheDocument()
      expect(screen.queryByText('Daily Check-in')).not.toBeInTheDocument()
      expect(screen.queryByText(/Setup progress/)).not.toBeInTheDocument()
      const grid = await screen.findByRole('group', { name: 'Usage heatmap' })
      expect(within(grid).getAllByRole('button')).toHaveLength(365)
      expect(
        within(
          screen.getByLabelText('Usage heatmap', { selector: 'dl' })
        ).getByText('1,460')
      ).toBeVisible()
      const model = within(
        await screen.findByRole('table', { name: 'Usage by model' })
      ).getByRole('link', { name: /site-model/ })
      expect(model.getAttribute('href')).not.toContain('username=')
      const ranking = await screen.findByRole('list', {
        name: 'User Consumption Ranking',
      })
      const users = within(ranking).getAllByRole('link')
      expect(users).toHaveLength(2)
      expect(users[0].getAttribute('href')).toContain('username=alice')
      expect(users[0]).toHaveTextContent('$2')
      expect(
        screen.getByRole('link', { name: /Pro group/ }).getAttribute('href')
      ).toContain('group=Pro')
      await user.click(screen.getByRole('button', { name: 'Channels' }))
      expect(
        screen.getByRole('link', { name: /West/ }).getAttribute('href')
      ).toMatch(/channel=.*17/)
      await user.click(screen.getByRole('button', { name: '7 days' }))
      expect(await summary.findByText('1,460')).toBeVisible()
      expect(await summary.findByText('3')).toBeVisible()
      expect(await screen.findByText('carol')).toBeVisible()
      expect(vi.mocked(api.get).mock.calls.map(([url]) => url)).not.toContain(
        '/api/data/self'
      )
      expect(vi.mocked(api.get).mock.calls.map(([url]) => url)).not.toContain(
        '/api/data/flow/self'
      )
    }
  )

  it('discards site results and reverts to personal logs when the same account loses admin access', async () => {
    const auth = useAuthStore.getState().auth
    auth.setUser({ id: 1, username: 'operator', role: 10 })
    await renderOverview()
    expect(
      await screen.findByRole('link', { name: /site-model/ })
    ).toBeVisible()
    act(() =>
      auth.setUser({
        id: 1,
        username: 'operator',
        role: 1,
        request_count: 1,
        quota: 5000,
      })
    )
    expect(await screen.findByRole('button', { name: 'Wallet' })).toBeVisible()
    expect(screen.queryByText('alice')).not.toBeInTheDocument()
    expect(screen.queryByText('site-model')).not.toBeInTheDocument()
    expect(screen.queryByText('Pro group')).not.toBeInTheDocument()
    expect(screen.queryByText('Active users')).not.toBeInTheDocument()
    expect(
      await screen.findByText(
        'No usage logs available. Logs will appear here once API calls are made.'
      )
    ).toBeVisible()
  })

  it('allows retrying failed user statistics independently of the site totals', async () => {
    const user = userEvent.setup()
    userStatsError = true
    useAuthStore
      .getState()
      .auth.setUser({ id: 1, username: 'operator', role: 10 })
    await renderOverview()
    const summary = within(
      screen.getByRole('region', { name: 'Usage at a glance' })
    )
    expect(await summary.findByText('Failed to load data')).toBeVisible()
    expect(summary.getByText('1,440')).toBeVisible()
    userStatsError = false
    await user.click(await screen.findByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('alice')).toBeVisible()
    expect(summary.getByText('2')).toBeVisible()
  })

  it('displays one square per day and shows that day’s metrics on hover and keyboard focus', async () => {
    const user = userEvent.setup()
    usageRows = [
      {
        created_at: Math.floor(Date.now() / 1000),
        model_name: 'alpha',
        count: 70,
        token_used: 6744183,
        quota: 306950,
      },
    ]
    await renderOverview()
    const grid = await screen.findByRole('group', { name: 'Usage heatmap' })
    const dates = within(grid).getAllByRole('button')
    expect(dates).toHaveLength(30)
    expect(dates[29]).toHaveClass('aspect-square')
    expect(dates[29]).toHaveAttribute('aria-current', 'date')
    await user.hover(dates[29])
    const detail = await screen.findByRole('tooltip')
    for (const value of ['Today', '6,744,183', '70', '$0.6139', '1', 'alpha']) {
      expect(within(detail).getByText(value)).toBeVisible()
    }
    await user.unhover(dates[29])
    act(() => dates[29].focus())
    await user.keyboard('{ArrowLeft}')
    expect(dates[22]).toHaveFocus()
    expect(
      await within(await screen.findByRole('tooltip')).findByText('—')
    ).toBeVisible()
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    )
  })

  it('keeps all range totals visible when changing the heatmap metric', async () => {
    const user = userEvent.setup()
    const now = Math.floor(Date.now() / 1000)
    usageRows = [
      {
        created_at: now,
        model_name: 'alpha',
        token_used: 4183,
        count: 10,
        quota: 6950,
      },
      {
        created_at: now - 7 * 86400,
        model_name: 'beta',
        token_used: 6740000,
        count: 60,
        quota: 300000,
      },
    ]
    await renderOverview()
    const totals = await screen.findByLabelText('Usage heatmap', {
      selector: 'dl',
    })
    const metrics = screen.getByLabelText('Heatmap metric')
    await user.click(within(metrics).getByRole('button', { name: 'Requests' }))
    for (const value of ['6,744,183', '70', '$0.6139', '2 days', '1 / 1']) {
      expect(within(totals).getByText(value)).toBeVisible()
    }
  })

  it('keeps tapped day details open after a synthetic mouseleave until tapping outside', async () => {
    const user = userEvent.setup()
    await renderOverview()
    const grid = await screen.findByRole('group', { name: 'Usage heatmap' })
    const day = within(grid).getByRole('button', { current: 'date' })
    await user.pointer({ keys: '[TouchA]', target: day })
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Today')
    fireEvent.mouseLeave(day)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Today')
    await user.pointer({ keys: '[TouchA]', target: document.body })
    await waitFor(() =>
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    )
  })

  it('preserves every calendar day when there are no requests', async () => {
    await renderOverview()
    const grid = await screen.findByRole('group', { name: 'Usage heatmap' })
    expect(within(grid).getAllByRole('button')).toHaveLength(30)
  })

  it('presents the ambient header and responsive summary without losing metric labels or the wallet action', async () => {
    await renderOverview()

    const summary = await screen.findByRole('region', {
      name: 'Usage at a glance',
    })
    expect(
      within(summary).queryByText('Usage at a glance')
    ).not.toBeInTheDocument()
    expect(
      within(summary).queryByText('Monitor balance, usage, and request volume')
    ).not.toBeInTheDocument()
    for (const name of [
      'Credit remaining',
      'Period spend',
      'Cost per request',
      'Requests',
    ]) {
      expect(within(summary).getByText(name)).toBeVisible()
    }
    expect(within(summary).getByText('Total Tokens')).toBeVisible()
    expect(within(summary).getByText('Runway')).toBeVisible()
    expect(await within(summary).findByText('No recent usage')).toBeVisible()
    expect(
      within(summary).getByRole('button', { name: 'Wallet' })
    ).toHaveAttribute('href', '/wallet')
    expect(summary.querySelector('.grid')).toHaveClass(
      'grid-cols-2',
      'lg:grid-cols-4',
      'xl:grid-cols-5'
    )
    expect(
      screen
        .getByRole('heading', {
          name: 'Welcome back, dashboard-user',
          level: 1,
        })
        .closest('header')
        ?.querySelector('[data-slot="card"]')
    ).toHaveClass('ring-0', 'border-0')
  })

  it('uses the selected period for model totals and the log time filter', async () => {
    const user = userEvent.setup()
    const hour = Math.floor(Date.now() / 3600000) * 3600000
    usageRows = [
      {
        created_at: hour / 1000,
        model_name: 'alpha',
        count: 2,
        token_used: 80,
      },
      {
        created_at: hour / 1000 - 48 * 3600,
        model_name: 'beta',
        count: 5,
        token_used: 220,
      },
    ]
    await renderOverview()
    const table = await screen.findByRole('table', { name: 'Usage by model' })
    expect(within(table).getByText('alpha')).toBeVisible()
    expect(within(table).queryByText('beta')).not.toBeInTheDocument()
    const first = within(table).getByRole('link', { name: /alpha/ })
    expect(first.getAttribute('href')).toContain(
      `startTime=${hour - 23 * 3600000}`
    )
    expect(first.getAttribute('href')).toContain(
      `endTime=${hour + 3600000 - 1}`
    )

    await user.click(screen.getByRole('button', { name: '7 days' }))
    const beta = within(table).getByRole('link', { name: /beta/ })
    expect(beta.getAttribute('href')).toContain('model=beta')
    const firstDay = new Date(hour)
    firstDay.setDate(firstDay.getDate() - 6)
    expect(beta.getAttribute('href')).toContain(
      `startTime=${firstDay.setHours(0, 0, 0, 0)}`
    )
    expect(
      within(
        screen.getByRole('region', { name: 'Usage at a glance' })
      ).getByText('7')
    ).toBeVisible()
  })

  it('retries failed usage requests without treating them as an empty period', async () => {
    const user = userEvent.setup()
    usageError = true
    await renderOverview()
    const error = await screen.findByRole('alert')
    expect(error).toHaveTextContent('Failed to load data')
    usageError = false
    await user.click(within(error).getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(error).not.toBeInTheDocument())
    expect(
      within(
        screen.getByRole('region', { name: 'Usage at a glance' })
      ).getByText('No recent usage')
    ).toBeVisible()
  })

  it('shows usage first and only a header entry when setup is complete', async () => {
    await renderOverview()

    const toggle = await screen.findByRole('button', { name: 'Setup guide' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('heading', { name: 'Usage trends' })).toBeVisible()
    expect(screen.queryByText('Setup guide complete')).not.toBeInTheDocument()
    expect(screen.queryByText('Setup progress: 3/3')).not.toBeInTheDocument()
    for (const name of ['API Keys', 'Channels', 'Usage Logs', 'Pricing']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    const panel = document.querySelector(
      `[id="${toggle.getAttribute('aria-controls')}"]`
    )
    expect(panel).toBeInTheDocument()
    expect(panel).not.toBeVisible()
  })

  it('toggles the completed guide with the keyboard and restores focus after hiding it', async () => {
    const user = userEvent.setup()
    await renderOverview()
    const toggle = await screen.findByRole('button', { name: 'Setup guide' })

    await user.tab()
    expect(toggle).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(
      document.querySelector(`[id="${toggle.getAttribute('aria-controls')}"]`)
    ).toBeVisible()
    expect(
      screen.getByRole('heading', {
        name: 'Build on your API gateway in minutes',
      })
    ).toBeVisible()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^API Keys/ })).toBeVisible()
    )

    await user.keyboard(' ')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveFocus()
    await user.click(toggle)
    await user.click(screen.getByRole('button', { name: 'Hide setup guide' }))
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveFocus()
  })

  it('restores the completed guide preference after remounting', async () => {
    const user = userEvent.setup()
    const first = await renderOverview()
    await user.click(await screen.findByRole('button', { name: 'Setup guide' }))
    first.unmount()

    const second = await renderOverview()
    expect(
      await screen.findByRole('button', { name: 'Setup guide' })
    ).toHaveAttribute('aria-expanded', 'true')
    await user.click(screen.getByRole('button', { name: 'Hide setup guide' }))
    second.unmount()

    await renderOverview()
    expect(
      await screen.findByRole('button', { name: 'Setup guide' })
    ).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Setup guide complete')).not.toBeInTheDocument()
  })

  it('keeps the existing progress banner when an incomplete guide is manually collapsed', async () => {
    const user = userEvent.setup()
    useAuthStore
      .getState()
      .auth.setUser({ id: 1, username: 'new-user', role: 1 })
    await renderOverview()

    await user.click(
      await screen.findByRole('button', { name: 'Hide setup guide' })
    )
    expect(screen.getByText('Setup progress: 1/3')).toBeVisible()
    expect(
      screen.getByText('Setup guide is collapsed. Expand it anytime.')
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'API Keys' })).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Setup guide' })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show setup guide' }))
    expect(
      screen.getByRole('button', { name: 'Hide setup guide' })
    ).toBeVisible()
  })

  it('removes the collapsed progress banner when the remaining setup step completes', async () => {
    useAuthStore.getState().auth.setUser({
      id: 1,
      username: 'dashboard-user',
      role: 1,
      quota: 1000000,
    })
    window.localStorage.setItem(storageKey, 'collapsed')
    await renderOverview()
    expect(await screen.findByText('Setup progress: 2/3')).toBeVisible()

    act(() => {
      useAuthStore.getState().auth.setUser({
        id: 1,
        username: 'dashboard-user',
        role: 1,
        quota: 1000000,
        request_count: 1,
      })
    })
    expect(
      await screen.findByRole('button', { name: 'Setup guide' })
    ).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(/Setup progress:/)).not.toBeInTheDocument()
  })

  it('does not show a completed setup entry when the key lookup fails', async () => {
    keyLookupError = new Error('Key lookup unavailable')
    await renderOverview()

    expect(
      await screen.findByRole('button', { name: 'Hide setup guide' })
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Setup guide' })
    ).not.toBeInTheDocument()
  })
})
