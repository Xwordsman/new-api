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

import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'
import { createAppQueryClient } from '@/lib/query-client'
import { useAuthStore } from '@/stores/auth-store'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { DrawAdminLedgers } from '../components/admin-ledgers'
import { ChanceAdjustmentDialog } from '../components/chance-adjustment-dialog'
import { DrawSettingsForm } from '../components/settings-form'
import { useDrawStore } from '../draw-store'
import { LuckyDrawPage } from '../index'
import { drawSettingsSchema } from '../lib/schema'
import type { DrawDashboard, DrawResult, DrawSettings } from '../types'

let client: QueryClient
let dashboard: DrawDashboard
let savedResult: DrawResult | null
const initialConfig = useSystemConfigStore.getState()
const settings: DrawSettings = {
  multi: {
    enabled: true,
    bonus_enabled: true,
    user_daily_quota: 2500000,
    site_daily_quota: 10000000,
    tiers: [
      { count: 3, enabled: true, weight: 50000, bonus_quota: 500000 },
      { count: 5, enabled: true, weight: 100000, bonus_quota: 500000 },
      { count: 10, enabled: true, weight: 200000, bonus_quota: 1000000 },
    ],
  },
  version: 3,
  enabled: true,
  cutover_at: 1794400000,
  threshold_amount: '50',
  currency: 'CNY',
  recharge_mode: 'lifetime',
  lookback_days: 30,
  include_subscriptions: false,
  eligibility_days: 0,
  renew_on_recharge: true,
  daily_attempts: 0,
  timezone: 'Asia/Shanghai',
  starts_at: 0,
  ends_at: 0,
  allowed_groups: '',
  daily_budget_quota: 0,
  total_budget_quota: 0,
  user_cap_quota: 0,
  follow_registration_risk: true,
  require_turnstile: false,
  show_winners: false,
  prizes: [
    {
      id: 'a',
      name: 'First prize',
      kind: 'credit',
      quota: 500000,
      weight: 500000,
      stock: 0,
      color: '#64748b',
    },
    {
      id: 'b',
      name: 'Small prize',
      kind: 'credit',
      quota: 5000,
      weight: 300000,
      stock: 0,
      color: '#0d9488',
    },
    {
      id: 'c',
      name: 'Bronze prize',
      kind: 'credit',
      quota: 25000,
      weight: 150000,
      stock: 0,
      color: '#2563eb',
    },
    {
      id: 'd',
      name: 'Silver prize',
      kind: 'credit',
      quota: 50000,
      weight: 40000,
      stock: 0,
      color: '#7c3aed',
    },
    {
      id: 'e',
      name: 'Gold prize',
      kind: 'credit',
      quota: 500000,
      weight: 9000,
      stock: 0,
      color: '#d97706',
    },
    {
      id: 'f',
      name: 'Grand prize',
      kind: 'credit',
      quota: 5000000,
      weight: 1000,
      stock: 0,
      color: '#e11d48',
    },
  ],
}

beforeEach(() => {
  localStorage.clear()
  useDrawStore.setState({ requests: {} })
  useAuthStore.getState().auth.setUser({ id: 7, username: 'alice', role: 1 })
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
  const { multi, ...rules } = structuredClone(settings)
  dashboard = {
    options: multi.tiers.map(({ count, bonus_quota }) => ({
      count,
      bonus_quota,
      bonus_limited: false,
      reason: '',
    })),
    rules: {
      ...rules,
      prizes: settings.prizes.map(({ id, name, kind, quota, color }) => ({
        id,
        name,
        kind,
        quota,
        color,
      })),
    },
    account: {
      user_id: 7,
      state: 'active',
      reason: '',
      updated_by: 0,
      updated_at: 0,
      attempts: 0,
      remaining_chances: 1,
      manual_chances: 0,
      spent_chances: 0,
      next_reset_at: 1794499200,
      total_draws: 0,
      total_quota: 0,
    },
    qualified_amount: '0',
    remaining_amount: '50',
    expires_at: 0,
    remaining_attempts: 1,
    reason: '',
    drawable: true,
    verification_required: false,
  }
  savedResult = null
  client = createAppQueryClient()
  client.setDefaultOptions({
    queries: { retry: false, gcTime: 0, staleTime: Infinity },
    mutations: { retry: false },
  })
  client.setQueryData(['status'], {
    extension_features: { lucky_draw: true },
    turnstile_site_key: 'test-site-key',
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (String(url).endsWith('/dashboard')) {
      return { data: { success: true, data: dashboard } }
    }
    if (String(url).includes('/result/')) {
      return { data: { success: true, data: savedResult } }
    }
    if (String(url).endsWith('/history') && savedResult) {
      return {
        data: {
          success: true,
          data: { items: [savedResult.record], total: 1 },
        },
      }
    }
    return { data: { success: true, data: { items: [], total: 0 } } }
  })
  vi.spyOn(api, 'post').mockImplementation(async (_url, input) => {
    const request = input as {
      request_key: string
      version: number
      count: number
      expect_bonus: boolean
    }
    const bonus = request.expect_bonus
      ? (dashboard.options?.find((option) => option.count === request.count)
          ?.bonus_quota ?? 0)
      : 0
    savedResult = {
      record: {
        id: 10,
        user_id: 7,
        request_key: request.request_key,
        settings_version: request.version,
        prize_id: 'b',
        prize_name: 'Small prize',
        draw_count: request.count,
        bonus_quota: bonus,
        bonus_eligible: request.expect_bonus,
        items:
          request.count > 1
            ? Array.from({ length: request.count }, () => ({
                id: 'b',
                name: 'Small prize',
                quota: 5000,
              }))
            : undefined,
        quota_awarded: 5000 * request.count + bonus,
        created_at: 1794400000,
      },
      prizes: structuredClone(dashboard.rules.prizes),
      replay: false,
    }
    return { data: { success: true, data: savedResult } }
  })
  vi.spyOn(toast, 'error').mockImplementation(() => 'error-toast')
  vi.spyOn(toast, 'success').mockImplementation(() => 'success-toast')
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})

afterEach(async () => {
  cleanup()
  client.clear()
  useDrawStore.setState({ requests: {} })
  useAuthStore.getState().auth.reset()
  useSystemConfigStore.setState(initialConfig)
  delete window.turnstile
  vi.restoreAllMocks()
  await i18next.changeLanguage('en')
  i18next.removeResourceBundle('zhCN', 'translation')
  localStorage.clear()
})

async function renderDraw() {
  const root = createRootRoute()
  const route = createRoute({
    getParentRoute: () => root,
    path: '/lucky-draw',
    component: LuckyDrawPage,
  })
  const wallet = createRoute({
    getParentRoute: () => root,
    path: '/wallet',
    component: () => <h1>Wallet</h1>,
  })
  const router = createRouter({
    routeTree: root.addChildren([route, wallet]),
    history: createMemoryHistory({ initialEntries: ['/lucky-draw'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

test('mounting never submits a draw, and disabled activities hide the draw button', async () => {
  dashboard.rules.enabled = false
  dashboard.drawable = false
  await renderDraw()
  expect(await screen.findByText('Lucky draw is not enabled')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Draw now' })
  ).not.toBeInTheDocument()
  expect(api.post).not.toHaveBeenCalled()
})

test('no remaining chances blocks drawing and translates the server reason', async () => {
  i18next.addResourceBundle('zhCN', 'translation', zh.translation)
  dashboard.drawable = false
  dashboard.reason = 'No lucky draw chances remain'
  dashboard.remaining_attempts = 0
  dashboard.account.remaining_chances = 0
  dashboard.qualified_amount = '20'
  dashboard.remaining_amount = '30'
  await renderDraw()
  expect(await screen.findByRole('button', { name: 'Draw now' })).toBeDisabled()
  const summary = screen.getByRole('region', { name: 'alice' })
  expect(summary).toContainElement(screen.getByText(dashboard.reason))
  await act(() => i18next.changeLanguage('zhCN'))
  expect(within(summary).getByText('没有剩余抽奖次数')).toHaveAttribute(
    'role',
    'status'
  )
  expect(api.post).not.toHaveBeenCalled()
})

test('spend progress explains the funding limit and the cutover', async () => {
  const user = userEvent.setup()
  dashboard.rules.recharge_mode = 'spend'
  dashboard.qualified_amount = '20'
  dashboard.remaining_amount = '30'
  dashboard.available_principal = '10'
  await renderDraw()
  const summary = await screen.findByRole('region', { name: 'alice' })
  expect(
    within(summary).getByRole('progressbar', { name: 'Progress this round' })
  ).toHaveAttribute('aria-valuenow', '40')
  expect(
    within(summary).getByText('Eligible principal left: ¥10')
  ).toBeVisible()
  expect(
    within(summary).getByText(
      'Recharge at least ¥20, then spend ¥30 to earn 1 draw chance.'
    )
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Prize pool and rules' }))
  expect(await screen.findByText(/2026-12-17/)).toBeVisible()
})

test('the wheel and personal summary share the top row with full-width history below', async () => {
  const user = userEvent.setup()
  dashboard.account.spent_chances = 4
  dashboard.account.total_draws = 6
  dashboard.account.total_quota = 1250000
  dashboard.qualified_amount = '20'
  dashboard.remaining_amount = '30'
  await renderDraw()
  const wheel = await screen.findByRole('region', { name: 'Prize wheel' })
  const summary = screen.getByRole('region', { name: 'alice' })
  const history = screen.getByRole('region', { name: 'My draw history' })
  expect(wheel.parentElement).toHaveClass('grid', '@3xl/draw:grid-cols-2')
  expect(wheel.parentElement).toContainElement(summary)
  expect(wheel.parentElement).not.toContainElement(history)
  expect(within(wheel).getByRole('button', { name: 'Draw now' })).toBeEnabled()
  expect(
    within(summary).getByRole('progressbar', { name: 'Recharge this round' })
  ).toHaveAttribute('aria-valuenow', '40')
  expect(
    within(summary).getByText('Recharge ¥30 more to earn 1 draw chance.')
  ).toBeVisible()
  expect(
    within(summary).getByLabelText('Total chances earned')
  ).toHaveTextContent('5')
  expect(
    within(summary).getByLabelText('Available draw chances')
  ).toHaveTextContent('1')
  expect(within(summary).getByLabelText('Total earned')).toHaveTextContent(
    '$2.5'
  )
  expect(await within(history).findByText('No draw records yet')).toBeVisible()
  await user.click(within(summary).getByRole('link', { name: 'Recharge' }))
  expect(await screen.findByRole('heading', { name: 'Wallet' })).toBeVisible()
  expect(api.post).not.toHaveBeenCalled()
})

test('a full threshold starts a new round and keeps its own currency across languages', async () => {
  dashboard.rules.currency = 'USD'
  dashboard.rules.threshold_amount = '12.5'
  dashboard.remaining_amount = '12.5'
  await renderDraw()
  const progress = await screen.findByRole('progressbar')
  expect(progress).toHaveAttribute('aria-valuenow', '0')
  for (const language of [
    'zhCN',
    'zhTW',
    'en',
    'fr',
    'ru',
    'ja',
    'vi',
    'bad_locale!',
  ]) {
    await act(() => i18next.changeLanguage(language))
    expect(progress.getAttribute('aria-valuetext')).toMatch(
      /\$.*12[.,]5|12[.,]5.*\$/
    )
  }
})

test('site draw history is restricted to admins even when the role changes', async () => {
  useAuthStore.getState().auth.setUser({ id: 7, username: 'alice', role: 100 })
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (String(url).endsWith('/dashboard')) {
      return { data: { success: true, data: dashboard } }
    }
    if (!String(url).endsWith('/site-history')) {
      return { data: { success: true, data: { items: [], total: 0 } } }
    }
    const record = {
      id: 12,
      user_id: 8,
      username: 'bob',
      prize_name: 'Small prize',
      quota_awarded: 5000,
      created_at: 1792065600,
    }
    return { data: { success: true, data: { items: [record], total: 1 } } }
  })
  await renderDraw()
  const history = within(
    await screen.findByRole('region', { name: 'All draw records' })
  )
  expect(await history.findByText('bob')).toBeVisible()
  expect(history.getByText('Small prize')).toBeVisible()
  expect(api.get).toHaveBeenCalledWith(
    '/api/extensions/lucky-draw/site-history',
    {
      params: { p: 1, page_size: 10 },
    }
  )
  act(() => {
    useAuthStore.getState().auth.setUser({ id: 7, username: 'alice', role: 1 })
  })
  expect(screen.queryByText('bob')).not.toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'My draw history' })).toBeVisible()
})

test('the prize pool shows rewards without odds when the language changes', async () => {
  const user = userEvent.setup()
  i18next.addResourceBundle('zhCN', 'translation', zh.translation)
  await renderDraw()
  await user.click(
    await screen.findByRole('button', { name: 'Prize pool and rules' })
  )
  await screen.findByRole('dialog', { name: 'Prize pool and rules' })
  for (const language of ['en', 'zhCN']) {
    await act(() => i18next.changeLanguage(language))
    expect(screen.getByText(i18next.t('Available draw chances'))).toBeVisible()
    expect(
      screen.queryByText(i18next.t('Attempts remaining today'))
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(
        i18next.t(
          'Equal wheel sectors are decorative. The published probabilities determine each draw.'
        )
      )
    ).not.toBeInTheDocument()
    const prizes = await screen.findByRole('list', {
      name: i18next.t('Prize pool'),
    })
    expect(screen.getByRole('dialog')).not.toHaveTextContent(/[%％]/)
    for (const prize of settings.prizes) {
      expect(within(prizes).getByText(i18next.t(prize.name))).toBeVisible()
    }
    expect(
      within(prizes).queryByText(i18next.t('No reward'))
    ).not.toBeInTheDocument()
    expect(prizes).toHaveTextContent('0.01')
  }
})

test('multi-draw buttons show missing chances and one result includes all prizes and the bonus', async () => {
  const user = userEvent.setup()
  const matchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...matchMedia(query),
    matches: false,
  }))
  dashboard.remaining_attempts = dashboard.account.remaining_chances = 3
  await renderDraw()
  const three = await screen.findByRole('button', { name: '3 draws' })
  expect(three).toHaveTextContent('Chance for +$1')
  const five = screen.getByRole('button', { name: '5 draws' })
  expect(five).toBeDisabled()
  expect(five).toHaveTextContent('Chances needed: 2')
  expect(screen.getByRole('button', { name: '10 draws' })).toBeDisabled()
  await user.click(three)
  await user.click(
    await screen.findByRole('button', { name: 'Skip animation' })
  )
  const result = within(await screen.findByRole('dialog', { name: '3 draws' }))
  expect(api.post).toHaveBeenCalledTimes(1)
  expect(vi.mocked(api.post).mock.calls[0][1]).toMatchObject({
    count: 3,
    expect_bonus: true,
  })
  expect(result.getAllByRole('listitem')).toHaveLength(3)
  expect(result.getAllByText('$0.01')).toHaveLength(3)
  expect(result.getByText('$0.03')).toBeVisible()
  expect(result.getByText('+$1')).toBeVisible()
  expect(result.getByText('Credited to your wallet: $1.03')).toBeVisible()
  await user.keyboard('{Escape}')
  const summary = await screen.findByRole('region', { name: 'alice' })
  expect(summary).toContainElement(
    screen.getByText('Credited to your wallet: $1.03')
  )
  expect(within(summary).getByRole('button', { name: /3 draws/ })).toBeVisible()
  const history = within(
    await screen.findByRole('region', { name: 'My draw history' })
  )
  await user.click(await history.findByRole('button', { name: /3 draws/ }))
  const detail = await screen.findByRole('dialog', { name: '3 draws · #10' })
  expect(within(detail).getByText('Bonus hit')).toBeVisible()
  expect(detail).not.toHaveTextContent('%')
  expect(api.post).toHaveBeenCalledTimes(1)
})

test('multi-draw retries keep the selected tier and request key, including base-only batches', async () => {
  const user = userEvent.setup()
  const matchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query.includes('prefers-reduced-motion'),
  }))
  dashboard.remaining_attempts = dashboard.account.remaining_chances = 10
  dashboard.options = [
    { count: 10, reason: '', bonus_quota: 0, bonus_limited: true },
  ]
  vi.mocked(api.post).mockRejectedValueOnce(new Error('Network unavailable'))
  await renderDraw()
  const ten = await screen.findByRole('button', { name: '10 draws' })
  expect(ten).toHaveTextContent('Base only')
  await user.click(ten)
  await screen.findByRole('button', { name: 'Discard unfinished draw' })
  expect(screen.getByRole('button', { name: 'Draw now' })).toBeDisabled()
  const first = vi.mocked(api.post).mock.calls[0][1]
  expect(first).toMatchObject({ count: 10, expect_bonus: false })
  await user.click(ten)
  const result = await screen.findByRole('dialog', { name: '10 draws' })
  expect(vi.mocked(api.post).mock.calls[1][1]).toEqual(first)
  expect(within(result).getAllByRole('listitem')).toHaveLength(10)
  expect(result).toHaveTextContent('Credited to your wallet: $0.1')
  expect(result).not.toHaveTextContent('Bonus hit')
})

test('one verification covers the whole batch and a rejected bonus releases the selection', async () => {
  const user = userEvent.setup()
  let verify: (v: string) => void
  window.turnstile = {
    render: vi.fn((_element, options) => {
      verify = options.callback
      return 'batch-widget'
    }),
    remove: vi.fn(),
  }
  dashboard.remaining_attempts = dashboard.account.remaining_chances = 5
  dashboard.verification_required = true
  vi.mocked(api.post).mockResolvedValueOnce({
    data: {
      success: false,
      code: 'lucky_draw_rejected',
      message:
        'The bonus limit was reached. Refresh to continue with base rewards.',
    },
  })
  await renderDraw()
  await user.click(await screen.findByRole('button', { name: '5 draws' }))
  const dialog = await screen.findByRole('dialog', { name: 'Security Check' })
  expect(dialog).toHaveTextContent('This draw will use 5 chances.')
  act(() => verify('batch-proof'))
  await user.click(
    within(dialog).getByRole('button', { name: 'Verify and draw' })
  )
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  expect(api.post).toHaveBeenCalledTimes(1)
  expect(vi.mocked(api.post).mock.calls[0][1]).toMatchObject({
    count: 5,
    turnstile: 'batch-proof',
    expect_bonus: true,
  })
  expect(useDrawStore.getState().requests[7]).toBeUndefined()
  expect(screen.getByRole('button', { name: 'Draw now' })).toBeEnabled()
})

test('a network failure retries the same identity and updates the wallet only after a saved result', async () => {
  const user = userEvent.setup()
  const matchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...matchMedia(query),
    matches: false,
  }))
  vi.mocked(api.post).mockRejectedValueOnce(new Error('Network unavailable'))
  await renderDraw()
  const drawButton = await screen.findByRole('button', { name: 'Draw now' })
  expect(api.post).not.toHaveBeenCalled()
  await user.click(drawButton)
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  await waitFor(() => expect(drawButton).toBeEnabled())
  expect(
    await screen.findByText(
      'An unfinished draw was found. Retry to recover the same result.'
    )
  ).toBeVisible()
  const first = vi.mocked(api.post).mock.calls[0][1] as { request_key: string }
  await user.click(drawButton)
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2))
  expect(vi.mocked(api.post).mock.calls[1][1]).toEqual(first)
  const skip = await screen.findByRole('button', { name: 'Skip animation' })
  expect(screen.getByRole('button', { name: 'Drawing...' })).toBeDisabled()
  expect(
    screen.queryByText('Credited to your wallet: $0.01')
  ).not.toBeInTheDocument()
  await user.click(skip)
  const summary = screen.getByRole('region', { name: 'alice' })
  expect(summary).toContainElement(
    await screen.findByText('Credited to your wallet: $0.01')
  )
  expect(useDrawStore.getState().requests[7]).toMatchObject({
    key: first.request_key,
    resolved: true,
  })
  const history = screen.getByRole('region', { name: 'My draw history' })
  expect(await within(history).findByText('Small prize')).toBeVisible()
  expect(within(history).getByText('+$0.01')).toBeVisible()
})

test('refresh recovers the original prize snapshot even after the activity is disabled without posting', async () => {
  const key = 'saved-request-0001'
  useDrawStore.getState().remember(7, { key, version: 2, resolved: false })
  savedResult = {
    record: {
      id: 9,
      user_id: 7,
      request_key: key,
      settings_version: 2,
      prize_id: 'old',
      prize_name: 'Original prize',
      draw_count: 1,
      bonus_quota: 0,
      bonus_eligible: false,
      quota_awarded: 5000,
      created_at: 1794400000,
    },
    prizes: [{ ...settings.prizes[1], id: 'old', name: 'Original prize' }],
    replay: true,
  }
  dashboard.rules.enabled = false
  dashboard.drawable = false
  await renderDraw()
  expect(
    await screen.findByText('Credited to your wallet: $0.01')
  ).toBeVisible()
  expect(screen.getAllByText('Original prize').length).toBeGreaterThan(0)
  expect(
    screen.queryByRole('button', { name: 'Skip animation' })
  ).not.toBeInTheDocument()
  expect(api.get).toHaveBeenCalledWith(
    `/api/extensions/lucky-draw/result/${key}`,
    { params: undefined }
  )
  expect(api.post).not.toHaveBeenCalled()
})

test('human verification expires on failure and requires a new explicit proof', async () => {
  const user = userEvent.setup()
  let callbacks: Record<string, unknown> = {}
  window.turnstile = {
    render: vi.fn((_element, options) => {
      callbacks = options
      return 'test-widget'
    }),
    remove: vi.fn(),
  }
  dashboard.verification_required = true
  vi.mocked(api.post).mockResolvedValue({
    data: {
      success: false,
      message: 'Complete human verification before drawing',
    },
  })
  await renderDraw()
  await user.click(await screen.findByRole('button', { name: 'Draw now' }))
  const dialog = await screen.findByRole('dialog', { name: 'Security Check' })
  const submit = within(dialog).getByRole('button', { name: 'Verify and draw' })
  expect(submit).toBeDisabled()
  expect(api.post).not.toHaveBeenCalled()
  act(() => (callbacks.callback as (v: string) => void)('temporary-proof'))
  expect(submit).toBeEnabled()
  act(() => (callbacks['expired-callback'] as () => void)())
  expect(submit).toBeDisabled()
  act(() => (callbacks.callback as (v: string) => void)('valid-proof'))
  await user.click(submit)
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1))
  expect(vi.mocked(api.post).mock.calls[0][1]).toMatchObject({
    version: 3,
    turnstile: 'valid-proof',
  })
  await waitFor(() => expect(submit).toBeDisabled())
})

test('changing accounts drops the visible old result and never retries it as the new user', async () => {
  const key = 'alice-request-0001'
  useDrawStore.getState().remember(7, { key, version: 2, resolved: false })
  savedResult = {
    record: {
      id: 9,
      user_id: 7,
      request_key: key,
      settings_version: 2,
      prize_id: 'b',
      prize_name: 'Alice prize',
      draw_count: 1,
      bonus_quota: 0,
      bonus_eligible: false,
      quota_awarded: 5000,
      created_at: 1794400000,
    },
    prizes: settings.prizes,
    replay: true,
  }
  await renderDraw()
  expect(await screen.findByText('Alice prize')).toBeVisible()
  savedResult = null
  act(() =>
    useAuthStore.getState().auth.setUser({ id: 8, username: 'bob', role: 1 })
  )
  await waitFor(() =>
    expect(screen.queryByText('Alice prize')).not.toBeInTheDocument()
  )
  expect(api.post).not.toHaveBeenCalled()
})

test('settings preserve unsaved edits when refreshed and submit a precise probability total', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'put').mockImplementation(async (_url, input) => ({
    data: { success: true, data: { ...(input as DrawSettings), version: 5 } },
  }))
  const view = render(
    <QueryClientProvider client={client}>
      <DrawSettingsForm settings={structuredClone(settings)} />
    </QueryClientProvider>
  )
  const threshold = screen.getByRole('textbox', {
    name: 'Recharge amount per chance',
  })
  await user.clear(threshold)
  await user.type(threshold, '200')
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'How to earn chances' }),
    'spend'
  )
  expect(screen.queryByText('Include subscription payments')).toBeNull()
  expect(
    screen.getByRole('textbox', { name: 'Eligible spend per chance' })
  ).toHaveValue('200')
  const odds = screen.getAllByRole('spinbutton', {
    name: 'Bonus probability (%)',
  })
  expect(odds.map((input) => (input as HTMLInputElement).value)).toEqual([
    '5',
    '10',
    '20',
  ])
  await user.clear(odds[1])
  await user.type(odds[1], '7.25')
  view.rerender(
    <QueryClientProvider client={client}>
      <DrawSettingsForm
        settings={{
          ...structuredClone(settings),
          version: 4,
          threshold_amount: '300',
        }}
      />
    </QueryClientProvider>
  )
  expect(threshold).toHaveValue('200')
  expect(
    screen.getByText('Lucky draw settings changed. Reload before continuing.')
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Save settings' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
  expect(vi.mocked(api.put).mock.calls[0][1]).toMatchObject({
    version: 3,
    threshold_amount: '200',
    recharge_mode: 'spend',
    multi: {
      tiers: [{ weight: 50000 }, { weight: 72500 }, { weight: 200000 }],
    },
  })
  await waitFor(() =>
    expect(toast.success).toHaveBeenCalledWith('Lucky draw settings saved')
  )
})

test('settings reject incomplete odds, invalid groups, zero thresholds and no-win prizes', () => {
  expect(drawSettingsSchema.safeParse(settings).success).toBe(true)
  const badBonus = structuredClone(settings)
  badBonus.multi.tiers[0].weight = 1000001
  expect(drawSettingsSchema.safeParse(badBonus).success).toBe(false)
  const badOdds = structuredClone(settings)
  badOdds.prizes[0].weight -= 1
  expect(drawSettingsSchema.safeParse(badOdds).success).toBe(false)
  expect(
    drawSettingsSchema.safeParse({
      ...settings,
      allowed_groups: 'default, other',
    }).success
  ).toBe(false)
  const empty = structuredClone(settings)
  empty.prizes.forEach((p) => {
    p.weight = 0
  })
  empty.prizes[0].weight = 1000000
  empty.prizes[0].kind = 'none'
  empty.prizes[0].quota = 0
  expect(
    drawSettingsSchema.safeParse({ ...settings, threshold_amount: '0' }).success
  ).toBe(false)
  expect(drawSettingsSchema.safeParse(empty).success).toBe(false)
})

test('an incomplete probability total displays its exact value and disables saving', () => {
  const incomplete = structuredClone(settings)
  incomplete.prizes[0].weight -= 1
  render(
    <QueryClientProvider client={client}>
      <DrawSettingsForm settings={incomplete} />
    </QueryClientProvider>
  )
  expect(screen.getByText('Total probability: 99.9999%')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Save settings' })).toBeDisabled()
})

test('admin records switch between recharge, account and adjustment tables', async () => {
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={client}>
      <DrawAdminLedgers />
    </QueryClientProvider>
  )
  const payments = screen.getByRole('tab', { name: 'Payment records' })
  await user.click(payments)
  expect(payments).toHaveAttribute('aria-selected', 'true')
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith(
      '/api/extensions/lucky-draw/chance-payments',
      { params: { p: 1, page_size: 10 } }
    )
  )
  await user.click(screen.getByRole('tab', { name: 'Chance adjustments' }))
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith(
      '/api/extensions/lucky-draw/adjustments',
      { params: { p: 1, page_size: 10 } }
    )
  )
})

test('manual chance adjustment requires a reason and retries the same request after network failure', async () => {
  const user = userEvent.setup()
  const close = vi.fn()
  vi.mocked(api.post).mockRejectedValueOnce(new Error('Network unavailable'))
  render(
    <QueryClientProvider client={client}>
      <ChanceAdjustmentDialog userId={7} onClose={close} />
    </QueryClientProvider>
  )
  await user.click(screen.getByRole('button', { name: 'Confirm' }))
  expect(api.post).not.toHaveBeenCalled()
  await user.type(
    screen.getByRole('textbox', { name: 'Reason' }),
    'Refund correction'
  )
  await user.click(screen.getByRole('button', { name: 'Confirm' }))
  const retry = await screen.findByRole('button', { name: 'Retry' })
  expect(screen.getByRole('textbox', { name: 'Reason' })).toBeDisabled()
  const request = vi.mocked(api.post).mock.calls[0][1]
  await user.click(retry)
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(vi.mocked(api.post).mock.calls[1]).toEqual([
    '/api/extensions/lucky-draw/accounts/7/chances',
    request,
  ])
})
