import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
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

import { api } from '@/lib/api'
import { createAppQueryClient } from '@/lib/query-client'

import { ProviderTable } from '../components/provider-table'
import { RewardRecordsTable } from '../components/records-table'
import type { RewardProvider, RewardRecord } from '../types'

const provider: RewardProvider = {
  provider_key: 'custom:7',
  name: 'Yaohuo',
  slug: 'yaohuo',
  custom: true,
  login_enabled: true,
  signup_supported: true,
  enabled: false,
  amount_usd: '0',
  revision: 4,
  updated_at: 0,
  updated_by: 0,
}

const pending: RewardRecord = {
  user_id: 231,
  username: 'new-member',
  display_name: 'New member',
  provider_key: provider.provider_key,
  provider_name: provider.name,
  amount_usd: '1.234567',
  state: 'pending',
  risk_reason: 'Registration risk requires review',
  created_at: 1796256000,
  credited_at: 0,
  reviewed_at: 0,
  reviewed_by: 0,
  review_reason: '',
}

let client: QueryClient

beforeEach(() => {
  client = createAppQueryClient()
  client.setDefaultOptions({
    queries: { retry: false, gcTime: 0, staleTime: Infinity },
    mutations: { retry: false },
  })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { items: [pending], total: 1, page: 1 } },
  })
  vi.spyOn(api, 'put').mockResolvedValue({
    data: {
      success: true,
      data: { ...provider, enabled: true, amount_usd: '1.000002', revision: 5 },
    },
  })
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: null },
  })
  vi.spyOn(toast, 'error').mockImplementation(() => 'error-toast')
  vi.spyOn(toast, 'success').mockImplementation(() => 'success-toast')
})

afterEach(async () => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  await i18next.changeLanguage('en')
})

test('saving a provider validates the USD amount and preserves edits after a rejected save', async () => {
  const user = userEvent.setup()
  vi.mocked(api.put).mockResolvedValueOnce({
    data: {
      success: false,
      message:
        'Signup reward changed or was already processed. Refresh and try again.',
    },
  })
  render(
    <QueryClientProvider client={client}>
      <ProviderTable providers={[provider]} />
    </QueryClientProvider>
  )
  const amount = screen.getByRole('textbox', {
    name: 'Reward for Yaohuo (USD)',
  })
  const save = screen.getByRole('button', { name: 'Save' })
  expect(save).toBeDisabled()
  await user.click(
    screen.getByRole('switch', { name: 'Enable reward for Yaohuo' })
  )
  await user.clear(amount)
  await user.type(amount, '10001')
  await user.click(save)
  expect(
    await screen.findByText(
      'Enter a USD amount from 0 to 10,000 with up to six decimal places'
    )
  ).toBeVisible()
  expect(amount).toHaveAttribute('aria-invalid', 'true')
  expect(api.put).not.toHaveBeenCalled()
  await user.clear(amount)
  await user.type(amount, '1.000002')
  await user.click(save)
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(amount).toHaveValue('1.000002')
  expect(screen.getByRole('switch')).toBeChecked()
  await waitFor(() => expect(save).toBeEnabled())
  await user.click(save)
  await waitFor(() => expect(toast.success).toHaveBeenCalled())
  expect(api.put).toHaveBeenLastCalledWith(
    '/api/extensions/oauth-rewards/admin/settings',
    {
      provider_key: 'custom:7',
      revision: 4,
      enabled: true,
      amount_usd: '1.000002',
    }
  )
  expect(save).toBeDisabled()
})

test('a login-only provider cannot enable or save a registration reward', async () => {
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={client}>
      <ProviderTable
        providers={[
          {
            ...provider,
            provider_key: 'builtin:telegram_id',
            name: 'Telegram',
            slug: 'telegram',
            signup_supported: false,
          },
        ]}
      />
    </QueryClientProvider>
  )
  expect(screen.getByText('Login only; signup is unavailable')).toBeVisible()
  const toggle = screen.getByRole('switch', {
    name: 'Enable reward for Telegram',
  })
  expect(toggle).toHaveAttribute('aria-disabled', 'true')
  await user.click(toggle)
  expect(toggle).not.toBeChecked()
  expect(api.put).not.toHaveBeenCalled()
  expect(
    screen.getByRole('textbox', { name: 'Reward for Telegram (USD)' })
  ).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
})

test('searching resets pagination, searching again refreshes results, and reset clears all filters', async () => {
  const user = userEvent.setup()
  vi.mocked(api.get).mockResolvedValueOnce({
    data: { success: true, data: { items: [pending], total: 40, page: 1 } },
  })
  render(
    <QueryClientProvider client={client}>
      <RewardRecordsTable providers={[provider]} />
    </QueryClientProvider>
  )
  await screen.findByText('#231 new-member')
  await user.click(screen.getByRole('button', { name: 'Go to next page' }))
  await waitFor(() =>
    expect(api.get).toHaveBeenLastCalledWith(
      '/api/extensions/oauth-rewards/admin/records',
      {
        params: { state: '', provider_key: '', user_id: '', page: 2 },
      }
    )
  )
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Third-party login' }),
    'custom:7'
  )
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Reward status' }),
    'pending'
  )
  await user.type(screen.getByRole('textbox', { name: 'User ID' }), '231')
  await user.click(screen.getByRole('button', { name: 'Search' }))
  await waitFor(() =>
    expect(api.get).toHaveBeenLastCalledWith(
      '/api/extensions/oauth-rewards/admin/records',
      {
        params: {
          state: 'pending',
          provider_key: 'custom:7',
          user_id: '231',
          page: 1,
        },
      }
    )
  )
  expect(
    screen.getByRole('button', { name: 'Go to previous page' })
  ).toBeDisabled()
  vi.mocked(api.get).mockResolvedValueOnce({
    data: {
      success: true,
      data: {
        items: [{ ...pending, username: 'refreshed-member' }],
        total: 1,
        page: 1,
      },
    },
  })
  await user.click(screen.getByRole('button', { name: 'Search' }))
  expect(await screen.findByText('#231 refreshed-member')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  expect(screen.getByRole('textbox', { name: 'User ID' })).toHaveValue('')
  expect(
    screen.getByRole('combobox', { name: 'Third-party login' })
  ).toHaveValue('')
  expect(screen.getByRole('combobox', { name: 'Reward status' })).toHaveValue(
    ''
  )
  expect(await screen.findByText('#231 new-member')).toBeVisible()
})

test('only pending records can be reviewed and a failed review stays open for retry', async () => {
  const user = userEvent.setup()
  vi.mocked(api.get).mockResolvedValue({
    data: {
      success: true,
      data: {
        items: [
          pending,
          { ...pending, user_id: 232, state: 'credited' },
          { ...pending, user_id: 233, state: 'rejected' },
        ],
        total: 3,
        page: 1,
      },
    },
  })
  vi.mocked(api.post).mockResolvedValueOnce({
    data: {
      success: false,
      message: 'Signup reward cannot be credited to this account',
    },
  })
  render(
    <QueryClientProvider client={client}>
      <RewardRecordsTable providers={[provider]} />
    </QueryClientProvider>
  )
  const approve = await screen.findByRole('button', { name: 'Approve' })
  expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(1)
  expect(screen.getAllByRole('button', { name: 'Reject' })).toHaveLength(1)
  expect(screen.getAllByText('$1.234567')).toHaveLength(3)
  await act(() => i18next.changeLanguage('fr'))
  expect(screen.getAllByText(/^1,234567\s\$$/)).toHaveLength(3)
  await act(() => i18next.changeLanguage('en'))
  await user.click(approve)
  const dialog = await screen.findByRole('alertdialog', {
    name: 'Approve signup reward',
  })
  const reason = within(dialog).getByRole('textbox', { name: 'Review reason' })
  const confirm = within(dialog).getByRole('button', {
    name: 'Approve and credit',
  })
  await user.click(reason)
  await user.paste('📋📋')
  await user.click(confirm)
  expect(
    await within(dialog).findByText('Enter at least three characters')
  ).toBeVisible()
  expect(api.post).not.toHaveBeenCalled()
  await user.clear(reason)
  await user.paste('审'.repeat(167))
  await user.click(confirm)
  expect(
    await within(dialog).findByText('Enter a reason of at most 500 bytes.')
  ).toBeVisible()
  expect(api.post).not.toHaveBeenCalled()
  await user.clear(reason)
  await user.type(reason, '  Verified provider ownership  ')
  await user.click(confirm)
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(dialog).toBeVisible()
  expect(reason).toHaveValue('  Verified provider ownership  ')
  await waitFor(() => expect(confirm).toBeEnabled())
  vi.mocked(api.get).mockResolvedValueOnce({
    data: {
      success: true,
      data: { items: [{ ...pending, state: 'credited' }], total: 1, page: 1 },
    },
  })
  await user.click(confirm)
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
  expect(api.post).toHaveBeenLastCalledWith(
    '/api/extensions/oauth-rewards/admin/review',
    {
      user_id: 231,
      approve: true,
      reason: 'Verified provider ownership',
    }
  )
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Approve' })
    ).not.toBeInTheDocument()
  )
  expect(within(screen.getByRole('table')).getByText('Credited')).toBeVisible()
})

test('empty reward records explain that historical accounts are not rewarded retroactively', async () => {
  vi.mocked(api.get).mockResolvedValue({
    data: { success: true, data: { items: [], total: 0, page: 1 } },
  })
  render(
    <QueryClientProvider client={client}>
      <RewardRecordsTable providers={[provider]} />
    </QueryClientProvider>
  )
  expect(await screen.findByText('No signup rewards found')).toBeVisible()
  expect(
    screen.getByText(
      'New third-party signup rewards will appear here. Existing accounts are not rewarded retroactively.'
    )
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Go to next page' })).toBeDisabled()
})
