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
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import type { PropsWithChildren, ReactElement } from 'react'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import en from '@/i18n/locales/en.json'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import type { Action, Settings, Ticket, Wallet } from '../api'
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
  group: 'invite-trial',
  pool: 'default',
  models: ['gpt-5-mini'],
  claimDays: 7,
  qualification: 'usage',
  maxInvites: 10,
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
    .init({ lng: 'en', resources: { en } })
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

it('requires a manual claim and activation before showing key access', async () => {
  const user = userEvent.setup()
  const ticket: Ticket = {
    id: 7,
    kind: 'invite',
    hours: 3,
    ratio: 0.001,
    limit: 5000000,
    used: 0,
    route: 'benefits:invite-trial',
    models: settings.models,
    state: 'reserved',
    deadline: 200000,
    starts: 0,
    ends: 0,
  }
  let wallet: Wallet = {
    aff: 'abc',
    invited: 1,
    qualified: 1,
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
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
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
  expect(
    screen.queryByRole('button', { name: 'Activate coupon' })
  ).not.toBeInTheDocument()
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
  expect(post.mock.calls.map((call) => call[1])).toEqual([
    { action: 'trial' },
    { action: 'daily' },
    { action: 'claim', id: 7 },
    { action: 'activate', id: 7 },
  ])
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
      data: { settings, stats, pools: ['default'], unit: 500000 },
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
