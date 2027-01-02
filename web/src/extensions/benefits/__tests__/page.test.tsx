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
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import type { PropsWithChildren, ReactElement } from 'react'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { NewYearContext } from '@/extensions/new-year-theme/context'
import en from '@/i18n/locales/en.json'
import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'
import { formatTimestamp } from '@/lib/format'
import { ROLE } from '@/lib/roles'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useAuthStore } from '@/stores/auth-store'

import type { Action, Settings, Ticket, Wallet } from '../api'
import { BenefitsLink } from '../benefits-link'
import { BenefitsPage } from '../page'
import { BenefitsSettingsPage } from '../settings-page'

vi.mock('@/components/layout', () => {
  function Layout({ children }: PropsWithChildren) {
    return children
  }
  return {
    PublicLayout: Layout,
    SectionPageLayout: Object.assign(Layout, {
      Title: Layout,
      Actions: Layout,
      Content: Layout,
    }),
  }
})
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ to, children }: PropsWithChildren<{ to: string }>) => (
    <a href={to}>{children}</a>
  ),
}))

const settings: Settings = {
  version: 1,
  enabled: true,
  paused: false,
  issuing: true,
  trial: true,
  amount: 0.2,
  days: 7,
  budget: 20,
  invitedOnly: false,
  allowTrial: true,
  rules: {
    daily: { enabled: true, hours: 1, ratio: 0.001, cap: 5 },
    invite: { enabled: true, hours: 3, ratio: 0.001, cap: 10 },
    payment: { enabled: false, hours: 6, ratio: 0.001, cap: 20 },
    spend: { enabled: false, hours: 12, ratio: 0.001, cap: 30 },
  },
  group: 'vip',
  claimDays: 7,
  qualification: 'usage',
  maxInvites: 10,
  firstInviteHours: 1,
  secondInviteHours: 2,
  firstPayment: 10,
  spend: 5,
  concurrency: 1,
  rpm: 10,
  dailyCap: 30,
  inviteBudget: 1000,
  costRatio: 0,
  qqName: 'Community',
  qqNumber: '1234567',
  qqLink: 'https://qm.qq.com/q/community',
  qr: '',
}
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, gcTime: 0 } },
})
const translations = i18next.createInstance()
beforeEach(async () => {
  await translations
    .use(initReactI18next)
    .init({ lng: 'en', resources: { en, zh } })
  useAuthStore.getState().auth.setUser({ id: 2, username: 'member', role: 1 })
})
afterEach(() => {
  client.clear()
  useAuthStore.getState().auth.setUser(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
function mount(page: ReactElement) {
  render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={translations}>{page}</I18nextProvider>
    </QueryClientProvider>
  )
}

function emptyReport(url: string) {
  const data = url.includes('/claims')
    ? { activated: 0, consumed: 0 }
    : { settled: 0, consumed: 0, charged: 0, original: 0 }
  return {
    data: { success: true, data: { ...data, users: 0, total: 0, items: [] } },
  }
}

it.each([ROLE.ADMIN, ROLE.SUPER_ADMIN])(
  'shows a read-only preview for role %i and clears it when access changes',
  async (role) => {
    const admin = { id: 2, username: 'admin', role }
    useAuthStore.getState().auth.setUser(admin)
    client.setQueryData(STATUS_QUERY_KEY, {
      extension_features: { benefits: false },
    })
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url.includes('/admin/')) return emptyReport(url)
      const data =
        useAuthStore.getState().auth.user?.role === role
          ? {
              enabled: false,
              campaign: { ...settings, enabled: false },
              unit: 500000,
            }
          : { enabled: false }
      return { data: { success: true, data } }
    })
    const post = vi.spyOn(api, 'post')
    mount(
      <>
        <BenefitsLink />
        <BenefitsPage />
      </>
    )
    expect(await screen.findByText(/Plugin disabled/)).toBeVisible()
    expect(
      screen.getByRole('link', { name: 'Preview Invite and earn time' })
    ).toHaveAttribute('href', '/benefits')
    expect(screen.getByText('Community')).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Claim trial credit' })
    ).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Check in' })).toBeDisabled()
    expect(screen.queryByText('Sign in')).not.toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getAllByText('No matching records')).toHaveLength(2)
    )
    expect(get.mock.calls.map(([url]) => url)).toEqual([
      '/api/extensions/benefits/public',
      '/api/extensions/benefits/admin/claims?page=1&size=10',
      '/api/extensions/benefits/admin/usage?page=1&size=10&days=7',
    ])
    expect(post).not.toHaveBeenCalled()

    act(() =>
      useAuthStore.getState().auth.setUser({ ...admin, role: ROLE.USER })
    )
    expect(await screen.findByText('No event available')).toBeVisible()
    expect(screen.queryByText('Admins only')).not.toBeInTheDocument()
    expect(screen.queryByText('Community')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: /Invite and earn time/ })
    ).not.toBeInTheDocument()
    act(() => useAuthStore.getState().auth.setUser(null))
    expect(await screen.findByText('No event available')).toBeVisible()
    expect(screen.queryByText('Community')).not.toBeInTheDocument()
  }
)

it.each([
  { ratio: 0.001, hours: 3, title: '0.001× 邀新有礼', total: 27 },
  { ratio: 0.02, hours: 4, title: '邀新有礼', total: 35 },
])(
  'previews the New Year offer and shortcuts with an invite rate of $ratio',
  async ({ ratio, hours, title, total }) => {
    await translations.changeLanguage('zh')
    useAuthStore
      .getState()
      .auth.setUser({ id: 2, username: 'admin', role: ROLE.ADMIN })
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url.includes('/admin/')) return emptyReport(url)
      return {
        data: {
          success: true,
          data: {
            enabled: false,
            now: 1798732800,
            campaign: {
              ...settings,
              enabled: false,
              rules: {
                ...settings.rules,
                invite: { ...settings.rules.invite, hours, ratio },
              },
            },
            unit: 500000,
          },
        },
      }
    })
    mount(
      <NewYearContext.Provider
        value={{ available: true, expired: false, year: '2027' }}
      >
        <BenefitsPage />
      </NewYearContext.Provider>
    )
    expect(await screen.findByRole('heading', { name: title })).toBeVisible()
    expect(screen.getByText('新年特惠')).toBeVisible()
    expect(
      screen.getByText(`签到领 1 小时，邀请好友每天最多再赚 ${total} 小时`)
    ).toBeVisible()
    expect(screen.getByText(`${ratio}× 时长卡 · 1 小时`)).toBeVisible()
    for (const [i, value] of [1, 2, hours, hours, hours].entries()) {
      expect(
        screen.getByText(`第 ${i + 1} 位好友`).parentElement
      ).toHaveTextContent(`${value} 小时`)
    }
    expect(screen.getByRole('link', { name: '领取新人礼' })).toHaveAttribute(
      'href',
      '#welcome'
    )
    for (const name of [
      '测试余额 $0.00',
      '今日签到 待签到',
      '有效邀请 0 人',
      '专属分组 未激活',
    ]) {
      expect(screen.getByRole('link', { name })).toBeVisible()
    }
    const welcome = screen
      .getByRole('heading', { name: /新人测试余额/ })
      .closest('section')
    const daily = screen
      .getByRole('heading', { name: /每日签到/ })
      .closest('section')
    expect(welcome?.nextElementSibling).toBe(daily)
    expect(welcome).toHaveTextContent('$0.20')
    expect(daily).toHaveTextContent('0.001× 时长卡')
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '0'
    )
    expect(screen.getByRole('button', { name: '签到领卡' })).toBeDisabled()
  }
)

function couponAccount() {
  const ticket: Ticket = {
    id: 7,
    kind: 'invite',
    hours: 3,
    ratio: 0.001,
    limit: 5000000,
    used: 0,
    route: 'benefits:vip',
    models: ['gpt-5-mini'],
    state: 'reserved',
    claimedAt: 0,
    deadline: 200000,
    starts: 0,
    ends: 0,
  }
  const wallet: Wallet = {
    aff: 'abc',
    invited: 4,
    qualified: 3,
    todayInvites: [{ hours: 3, ratio: 0.001, state: 'reserved' }],
    daily: false,
    tickets: [ticket],
    clock: 10000,
    now: 10000,
    canClaim: true,
    newcomer: true,
    claimed: false,
    remaining: 0,
    expires: 0,
    trialState: '',
  }
  return { ticket, wallet }
}

it('filters sitewide claims and opens a coupon’s settled requests independently', async () => {
  useAuthStore
    .getState()
    .auth.setUser({ id: 3, username: 'admin', role: ROLE.ADMIN })
  const user = userEvent.setup()
  const { ticket, wallet } = couponAccount()
  const coupon = {
    ...ticket,
    username: 'report-user',
    owner: 89,
    friend: 21,
    claimedAt: 1798732800,
    state: 'active',
  }
  let failUsage = true
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url.endsWith('/public')) {
      return {
        data: {
          success: true,
          data: { enabled: true, campaign: settings, unit: 500000 },
        },
      }
    }
    if (url.endsWith('/me')) return { data: { success: true, data: wallet } }
    if (url.includes('/claims')) {
      const data = {
        total: 11,
        users: 2,
        activated: 5,
        consumed: 3,
        items: [coupon],
      }
      return { data: { success: true, data } }
    }
    if (failUsage) throw new Error('offline')
    if (!url.includes('ticket=7')) return emptyReport(url)
    const row = {
      id: 7,
      username: 'report-user',
      owner: 89,
      kind: 'invite',
      ratio: 0.001,
      started: 1798732800,
    }
    const data = {
      total: 2,
      users: 1,
      settled: 1,
      consumed: 1,
      original: 500000,
      charged: 500,
      items: [
        {
          ...row,
          requestId: 'request-1',
          state: 'settled',
          original: 500000,
          charged: 500,
        },
        {
          ...row,
          requestId: 'request-2',
          state: 'refunded',
          original: 0,
          charged: 0,
        },
      ],
    }
    return { data: { success: true, data } }
  })
  mount(<BenefitsPage />)
  const claims = within(
    await screen.findByRole('region', { name: 'Sitewide coupon claims' })
  )
  const usage = within(
    await screen.findByRole('region', { name: 'Sitewide coupon usage' })
  )
  expect(await claims.findByText('report-user')).toBeVisible()
  expect(claims.getByText(/0.001×/)).toHaveTextContent('UID 21')
  expect(claims.getByText('2027-01-01 00:00:00')).toBeVisible()
  failUsage = false
  await user.click(await usage.findByRole('button', { name: 'Retry' }))
  expect(await usage.findByText('No matching records')).toBeVisible()
  await user.click(claims.getByRole('button', { name: 'Go to next page' }))
  expect(await claims.findByText('2 / 2')).toBeVisible()
  await user.selectOptions(claims.getByLabelText('Coupon source'), 'invite')
  await user.type(claims.getByRole('searchbox'), '89{Enter}')
  expect(get).toHaveBeenCalledWith(
    '/api/extensions/benefits/admin/claims?page=1&size=10&kind=invite&user=89'
  )
  await user.click(await claims.findByRole('button', { name: 'View usage' }))
  expect(await usage.findByText('request-1')).toBeVisible()
  expect(usage.getByRole('searchbox')).toHaveValue('#7')
  expect(usage.getByLabelText('Time range')).toHaveValue('90')
  expect(usage.getByText('$0.999')).toBeVisible()
  expect(usage.getAllByText('—')).toHaveLength(2)
  await user.click(usage.getByRole('button', { name: 'Reset' }))
  expect(await usage.findByText('No matching records')).toBeVisible()
  expect(claims.getByRole('searchbox')).toHaveValue('89')
  act(() =>
    useAuthStore
      .getState()
      .auth.setUser({ id: 3, username: 'member', role: ROLE.USER })
  )
  expect(screen.queryByText('report-user')).not.toBeInTheDocument()
  expect(screen.queryByText('Admins only')).not.toBeInTheDocument()
})

it('requires a manual claim and activation before showing key access', async () => {
  const user = userEvent.setup()
  const { ticket, wallet: initial } = couponAccount()
  let wallet = initial
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    const data = url.endsWith('/public')
      ? { enabled: true, campaign: settings, unit: 500000 }
      : wallet
    return { data: { success: true, data } }
  })
  const post = vi.spyOn(api, 'post').mockImplementation(async (_url, input) => {
    const action = input as Action
    if (action.action === 'trial') {
      wallet = {
        ...wallet,
        claimed: true,
        canClaim: false,
        remaining: 100000,
        expires: 200000,
        trialState: 'active',
      }
    }
    if (action.action === 'daily') wallet = { ...wallet, daily: true }
    if (action.action === 'claim') {
      wallet = { ...wallet, tickets: [{ ...ticket, state: 'ready' }] }
    }
    if (action.action === 'activate') {
      wallet = {
        ...wallet,
        tickets: [{ ...ticket, state: 'active', starts: 10000, ends: 20800 }],
      }
    }
    return { data: { success: true, data: true } }
  })
  mount(<BenefitsPage />)
  const trial = await screen.findByText('Claim trial credit', {
    selector: 'button',
  })
  expect(screen.getByText(/sign-up\?aff=abc/)).toBeInTheDocument()
  expect(get.mock.calls.some(([url]) => url.includes('/admin/'))).toBe(false)
  expect(screen.queryByText('Admins only')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Activate coupon' })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1')
  expect(screen.getByText('3h unlocked today')).toBeVisible()
  expect(screen.getByText('Friend #1').parentElement).toHaveTextContent(
    '3 hours'
  )
  expect(screen.getByText('0.001× time pass · 2 hours')).toBeVisible()
  await user.click(trial)
  expect(await screen.findByRole('button', { name: 'Claimed' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Check in' }))
  expect(
    await screen.findByRole('button', { name: 'Checked in' })
  ).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Claim coupon' }))
  const activate = await screen.findByRole('button', {
    name: 'Activate coupon',
  })
  expect(screen.queryByText('API Keys')).not.toBeInTheDocument()
  await user.click(activate)
  expect((await screen.findByText('API Keys')).closest('a')).toHaveAttribute(
    'href',
    '/keys'
  )
  expect(screen.getByText('vip · gpt-5-mini')).toHaveClass(
    'max-h-24',
    'overflow-y-auto'
  )
  expect(post.mock.calls.map((call) => call[1])).toEqual([
    { action: 'trial' },
    { action: 'daily' },
    { action: 'claim', id: 7 },
    { action: 'activate', id: 7 },
  ])
})

it('explains the new user restriction and opens the correct coupon tab without activating a coupon', async () => {
  const user = userEvent.setup()
  const { ticket, wallet } = couponAccount()
  const claimed = { ...ticket, claimedAt: 9000 }
  const data = {
    ...wallet,
    newcomer: false,
    now: wallet.clock + 3600,
    canClaim: false,
    expiredCount: 1,
    historyCount: 2,
    tickets: [
      ticket,
      { ...claimed, id: 8, state: 'ready' },
      { ...claimed, id: 9, state: 'active', starts: 10000, ends: 20800 },
      { ...claimed, id: 10, state: 'active', starts: 20800, ends: 31600 },
      { ...claimed, id: 11, state: 'ready', deadline: 9999 },
    ],
  }
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    let response: unknown = data
    if (url.endsWith('/public')) {
      response = { enabled: true, campaign: settings, unit: 500000 }
    }
    if (url.includes('/history?')) {
      const past = [{ ...claimed, id: 6, state: 'expired' }]
      if (url.includes('filter=all')) {
        past.push({ ...claimed, id: 5, state: 'revoked' })
      }
      response = past
    }
    return { data: { success: true, data: response } }
  })
  const post = vi.spyOn(api, 'post')
  mount(<BenefitsPage />)
  const locked = await screen.findByRole('button', {
    name: 'Only for users who joined during the event',
  })
  expect(locked).toBeDisabled()
  expect(
    screen.queryByText('Try it without topping up')
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('link', { name: 'Claim welcome gift' })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('timer')).toHaveTextContent('06:00:00')
  expect(screen.getByRole('link', { name: 'Recharge' })).toHaveAttribute(
    'href',
    '/wallet'
  )
  const ready = screen.getByRole('tab', { name: 'Awaiting activation 1' })
  expect(ready).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByText('Pending coupons: 1 · 3h total')).toBeVisible()
  expect(screen.getByRole('tabpanel')).toHaveTextContent(
    `Activate by ${formatTimestamp(ticket.deadline + 3600).slice(0, 16)}`
  )
  expect(screen.getByRole('button', { name: 'Queue coupon' })).toBeEnabled()
  await user.click(screen.getByRole('tab', { name: 'Activated 2' }))
  expect(screen.getByText('Queued')).toBeVisible()
  expect(screen.getByText('API Keys')).toBeVisible()
  expect(get.mock.calls.every(([url]) => !url.includes('/history'))).toBe(true)
  await user.click(screen.getByRole('tab', { name: 'Expired 2' }))
  await waitFor(() =>
    expect(
      within(screen.getByRole('tabpanel')).getAllByText('Expired')
    ).toHaveLength(2)
  )
  expect(screen.queryByText('API Keys')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Queue coupon' })
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('tab', { name: 'All 6' }))
  expect(await screen.findByText('Revoked')).toBeVisible()
  await user.click(
    screen.getByRole('link', { name: 'Open coupons to activate' })
  )
  expect(ready).toHaveAttribute('aria-selected', 'true')
  expect(post).not.toHaveBeenCalled()
})

it('stops advertising the next reward once the referral limit is reached', async () => {
  const { wallet } = couponAccount()
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    const data = url.endsWith('/public')
      ? {
          enabled: true,
          campaign: { ...settings, maxInvites: 1 },
          unit: 500000,
        }
      : wallet
    return { data: { success: true, data } }
  })
  mount(<BenefitsPage />)
  expect(await screen.findByText(/Today’s referral limit/)).toBeVisible()
  expect(
    screen.queryByText(/Your next qualified referral/)
  ).not.toBeInTheDocument()
  expect(screen.getByText('3h unlocked today')).toBeVisible()
})

it('previews cumulative daily hours, validates and saves the three referral tiers', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        settings,
        stats: {},
        groups: [{ name: 'vip', models: ['gpt-5-mini'] }],
        unit: 500000,
      },
    },
  })
  const save = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  mount(<BenefitsSettingsPage />)
  const friends = await screen.findByRole('spinbutton', {
    name: 'Qualified referrals',
  })
  const submit = screen.getByRole('button', { name: 'Save changes' })
  for (const [count, hours] of [
    [1, 1],
    [2, 3],
    [3, 6],
    [4, 9],
    [11, 27],
  ]) {
    fireEvent.change(friends, { target: { value: String(count) } })
    expect(
      screen.getByText(new RegExp(`Preview · ${hours} hours · List price cap`))
    ).toBeVisible()
  }
  fireEvent.change(screen.getByLabelText('First referral (hours)'), {
    target: { value: '3' },
  })
  expect(submit).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Second referral (hours)'), {
    target: { value: '4' },
  })
  expect(submit).toBeDisabled()
  fireEvent.change(
    screen.getByLabelText('Third and later referrals (hours each)'),
    { target: { value: '5' } }
  )
  expect(screen.getByText(/Up to 47h per day/)).toBeVisible()
  await userEvent.click(submit)
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith('/api/extensions/benefits/settings', {
      ...settings,
      firstInviteHours: 3,
      secondInviteHours: 4,
      rules: {
        ...settings.rules,
        invite: { ...settings.rules.invite, hours: 5 },
      },
    })
  )
})

it('selects a system group, previews its live models and saves only the group name', async () => {
  const user = userEvent.setup()
  const groups = [
    { name: 'vip', models: ['gpt-5-mini'] },
    { name: 'empty', models: [] },
    { name: '活动专用', models: ['chat-a', 'chat-b'] },
  ]
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        settings: { ...settings, enabled: false, group: '' },
        groups,
        stats: {},
        unit: 500000,
      },
    },
  })
  const save = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  mount(<BenefitsSettingsPage />)
  const group = await screen.findByRole('combobox', { name: 'Group name' })
  const preview = screen.getByRole('button', {
    name: 'Preview Invite and earn time',
  })
  expect(preview).toHaveAttribute('href', '/benefits')
  expect(preview).toHaveAttribute('target', '_blank')
  await user.click(screen.getByRole('switch', { name: 'Enable' }))
  const submit = screen.getByRole('button', { name: 'Save changes' })
  expect(group).toHaveValue('')
  expect(submit).toBeDisabled()
  expect(screen.queryByLabelText('Channel pool')).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Models')).not.toBeInTheDocument()
  await user.selectOptions(group, 'vip')
  expect(screen.getByText('gpt-5-mini')).toBeVisible()
  await user.selectOptions(group, 'empty')
  expect(screen.getByText('No models available')).toBeVisible()
  expect(submit).toBeDisabled()
  await user.selectOptions(group, '活动专用')
  expect(screen.queryByText('gpt-5-mini')).not.toBeInTheDocument()
  expect(screen.getByText('chat-a').closest('.overflow-y-auto')).toHaveClass(
    'max-h-36'
  )
  expect(screen.getByText('chat-b')).toBeVisible()
  await user.click(submit)
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith('/api/extensions/benefits/settings', {
      ...settings,
      group: '活动专用',
    })
  )
})

it('previews the QQ group, accepts a custom QR and saves the automatic replacement', async () => {
  const user = userEvent.setup()
  const stats = {
    Invited: 1,
    Qualified: 0,
    Paid: 0,
    Retained: 0,
    Claimed: 0,
    Activated: 0,
    Original: 0,
  }
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        settings,
        stats,
        groups: [{ name: 'vip', models: ['gpt-5-mini'] }],
        unit: 500000,
      },
    },
  })
  const save = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  mount(<BenefitsSettingsPage />)
  fireEvent.change(await screen.findByLabelText('QQ group name'), {
    target: { value: 'Members' },
  })
  fireEvent.change(screen.getByLabelText('QQ group number'), {
    target: { value: '7654321' },
  })
  fireEvent.change(screen.getByLabelText('QQ invitation link'), {
    target: { value: 'https://qm.qq.com/q/members' },
  })
  expect(screen.getByText('Join QQ group').closest('a')).toHaveAttribute(
    'href',
    'https://qm.qq.com/q/members'
  )
  expect(screen.getByText(/7654321/)).toBeInTheDocument()
  const decode = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal(
    'Image',
    class {
      src = ''
      decode = decode
      naturalWidth = 128
      naturalHeight = 128
    }
  )
  await user.upload(
    screen.getByLabelText('Upload QR code'),
    new File(['qr'], 'qr.png', { type: 'image/png' })
  )
  expect(await screen.findByAltText('Scan with QQ to join')).toHaveAttribute(
    'src',
    'data:image/png;base64,cXI='
  )
  await user.click(screen.getByRole('button', { name: 'Generate from link' }))
  expect(screen.queryByAltText('Scan with QQ to join')).not.toBeInTheDocument()
  expect(screen.getByTitle('Scan with QQ to join')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith('/api/extensions/benefits/settings', {
      ...settings,
      qqNumber: '7654321',
      qqName: 'Members',
      qqLink: 'https://qm.qq.com/q/members',
      qr: '',
    })
  )
})
