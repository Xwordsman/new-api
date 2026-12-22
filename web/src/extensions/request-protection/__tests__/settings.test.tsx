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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { createAppQueryClient } from '@/lib/query-client'

import { RequestProtectionSettingsPage } from '../settings-page'
import type { ProtectionSettings } from '../types'

const settings: ProtectionSettings = {
  keywords: {
    enabled: true,
    combinations: true,
    block: ['custom marker'],
    suspend: ['suspend marker'],
  },
  suspend_until_review: false,
  channel_ids: [],
  categories: { jailbreak: true, theft: true, attack: true, sexual: true },
  reviewer: {
    enabled: false,
    suspicious_only: false,
    channel_id: 0,
    model: '',
    timeout_seconds: 20,
    failure_action: 'block',
  },
  store_evidence: false,
  automatic_suspend: false,
  revision: 4,
  enabled: true,
  mode: 'observe',
  groups: [],
  models: [],
  protocols: [],
  exempt_user_ids: [],
  suspend_exempt_user_ids: [],
  max_body_bytes: 128 * 1024 * 1024,
  max_text_bytes: 128 * 1024 * 1024,
  uninspected_action: 'observe',
  require_complete_text: false,
  upstream_action: 'observe',
  fail_closed: true,
  rules: [
    {
      id: 'example',
      name: 'Example override rule',
      enabled: true,
      kind: 'all',
      patterns: ['override', 'unrestricted'],
      sources: ['current'],
      action: 'observe',
      high_confidence: false,
      count_penalty: false,
    },
  ],
  window_minutes: 10,
  key_threshold: 3,
  key_suspend_minutes: 30,
  user_threshold: 10,
  user_suspend_minutes: 60,
  duplicate_seconds: 60,
  retention_days: 30,
  upstream_codes: [],
  alert_enabled: false,
  alert_emails: [],
  alert_minutes: 15,
  alert_threshold: 10,
}
let client: QueryClient

beforeEach(() => {
  client = createAppQueryClient()
  client.setDefaultOptions({
    queries: { retry: false, gcTime: 0 },
    mutations: { retry: false },
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url.endsWith('/ip-blacklist')) {
      return { data: { success: true, data: { revision: 0, items: [] } } }
    }
    const channels = [
      { id: 5, name: 'Business provider', type: 1, models: 'gpt-4.1' },
      { id: 900, name: 'Review provider', type: 1, models: 'review-model' },
    ]
    return {
      data: {
        success: true,
        data: url.endsWith('/channels') ? channels : settings,
      },
    }
  })
})
afterEach(() => {
  client.clear()
  vi.restoreAllMocks()
})

function renderSettings() {
  render(
    <QueryClientProvider client={client}>
      <RequestProtectionSettingsPage />
    </QueryClientProvider>
  )
}

it('validates a batch of IP blocks and removes a filtered entry after confirmation', async () => {
  const user = userEvent.setup()
  const addresses = ['192.0.2.12', '2001:db8::/48']
  const items = addresses.map((address) => ({
    address,
    created_at: 1800000000,
    expires_at: 1800604800,
    reason: 'Repeated requests',
    hits: 13,
    last_hit: 1800000001,
    last_route: '/api/user/login',
  }))
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValueOnce({
      data: { success: true, data: { revision: 1, items } },
    })
    .mockResolvedValueOnce({
      data: { success: true, data: { revision: 2, items: items.slice(1) } },
    })
  renderSettings()
  await user.click(await screen.findByRole('tab', { name: 'IP blacklist' }))
  await screen.findByText('No active IP blocks')
  await user.click(screen.getByRole('button', { name: 'Block IP' }))
  const input = await screen.findByRole('textbox', {
    name: 'IP addresses or CIDR ranges',
  })
  await user.type(input, '192.0.2.12\n::/0')
  await user.click(screen.getByRole('button', { name: 'Block' }))
  expect(await screen.findByText(/Enter a valid IP/)).toBeVisible()
  expect(put).not.toHaveBeenCalled()
  await user.clear(input)
  await user.type(input, addresses.join('\n'))
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Block duration' }),
    '7d'
  )
  await user.type(
    screen.getByRole('textbox', { name: 'Reason' }),
    'Repeated requests'
  )
  await user.click(screen.getByRole('button', { name: 'Block' }))
  await screen.findByText('2001:db8::/48')
  const url = '/api/extensions/request-protection/admin/ip-blacklist'
  expect(put).toHaveBeenCalledWith(url, {
    action: 'block',
    addresses,
    duration: '7d',
    reason: 'Repeated requests',
    revision: 0,
  })
  const search = screen.getByRole('searchbox', {
    name: 'Search by IP or reason',
  })
  await user.type(search, '192.0.')
  expect(screen.queryByText('2001:db8::/48')).not.toBeInTheDocument()
  expect(screen.getByText('13')).toBeVisible()
  expect(screen.getByText('/api/user/login')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Unblock IP' }))
  expect(put).toHaveBeenCalledTimes(1)
  await user.click(await screen.findByRole('button', { name: 'Remove' }))
  await screen.findByText('No results found')
  expect(put).toHaveBeenLastCalledWith(url, {
    action: 'unblock',
    addresses: ['192.0.2.12'],
    revision: 1,
  })
  await user.clear(search)
  expect(screen.getByText('2001:db8::/48')).toBeVisible()
})

it('keeps the IP block form open for correction when the range includes the administrator', async () => {
  const user = userEvent.setup()
  const message = 'This rule would block your current IP address.'
  const put = vi.spyOn(api, 'put').mockResolvedValueOnce({
    data: { success: false, message_key: message, message },
  })
  renderSettings()
  await user.click(await screen.findByRole('tab', { name: 'IP blacklist' }))
  await screen.findByText('No active IP blocks')
  await user.click(screen.getByRole('button', { name: 'Block IP' }))
  const input = await screen.findByRole('textbox', {
    name: 'IP addresses or CIDR ranges',
  })
  await user.type(input, '192.0.2.0/24')
  await user.click(screen.getByRole('button', { name: 'Block' }))
  expect(await screen.findByText(message)).toBeVisible()
  expect(input).toBeInvalid()
  expect(input).toHaveValue('192.0.2.0/24')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(await screen.findByText('No active IP blocks')).toBeVisible()
  expect(put).toHaveBeenCalledTimes(1)
})

it('rejects invalid limits and saves the configured scope, restriction threshold and mode', async () => {
  const user = userEvent.setup()
  const saved = {
    ...settings,
    revision: 5,
    mode: 'enforce',
    groups: ['gpt', 'premium'],
    key_threshold: 5,
    require_complete_text: true,
    upstream_action: 'hold_user',
  } as const
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true, data: saved } })
  renderSettings()
  await user.click(
    await screen.findByRole('button', { name: 'Advanced protection settings' })
  )
  const threshold = await screen.findByRole('spinbutton', {
    name: 'Key violation threshold',
  })
  expect(screen.getByText(/128 MiB.*MAX_REQUEST_BODY_MB/)).toBeVisible()
  expect(
    screen.queryByRole('spinbutton', { name: /Maximum inspected/ })
  ).not.toBeInTheDocument()
  await user.clear(threshold)
  await user.type(threshold, '-1')
  await user.click(screen.getAllByRole('button', { name: 'Save' })[0])
  await waitFor(() => expect(threshold).toHaveAttribute('aria-invalid', 'true'))
  expect(put).not.toHaveBeenCalled()
  await user.clear(threshold)
  await user.type(threshold, '5')
  await user.type(
    screen.getByRole('textbox', { name: 'Protected groups' }),
    'gpt\npremium'
  )
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Protection mode' }),
    'enforce'
  )
  await user.click(
    screen.getByRole('switch', { name: 'Block incomplete text inspection' })
  )
  expect(
    screen.queryByRole('option', { name: 'Pause user and group until review' })
  ).not.toBeInTheDocument()
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Upstream safety response' }),
    'hold_user'
  )
  vi.mocked(api.get).mockImplementation(async (url) => ({
    data: { success: true, data: url.endsWith('/channels') ? [] : saved },
  }))
  await user.click(screen.getAllByRole('button', { name: 'Save' })[0])
  await waitFor(() =>
    expect(put).toHaveBeenCalledExactlyOnceWith(
      '/api/extensions/request-protection/admin/settings',
      { ...saved, revision: 4 }
    )
  )
  await waitFor(() =>
    expect(screen.getAllByRole('button', { name: 'Save' })[0]).toBeDisabled()
  )
})

it('validates the suspension allowlist and saves it separately from inspection exemptions', async () => {
  const user = userEvent.setup()
  const saved = { ...settings, revision: 5, suspend_exempt_user_ids: [42, 81] }
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true, data: saved } })
  renderSettings()
  const allowlist = await screen.findByRole('textbox', {
    name: 'Automatic suspension allowlist',
  })
  await user.type(allowlist, '0')
  await user.click(screen.getAllByRole('button', { name: 'Save' })[0])
  await waitFor(() => expect(allowlist).toHaveAttribute('aria-invalid', 'true'))
  expect(put).not.toHaveBeenCalled()

  await user.clear(allowlist)
  await user.type(allowlist, '42\n81')
  await user.click(screen.getAllByRole('button', { name: 'Save' })[0])
  await waitFor(() =>
    expect(put).toHaveBeenCalledExactlyOnceWith(
      '/api/extensions/request-protection/admin/settings',
      { ...saved, revision: 4 }
    )
  )
})

it('preserves unsaved edits after a revision conflict and reloads only on explicit action', async () => {
  const user = userEvent.setup()
  const put = vi.spyOn(api, 'put').mockResolvedValue({
    data: {
      success: false,
      message: 'Request protection changed. Reload and try again.',
    },
  })
  renderSettings()
  await user.click(
    await screen.findByRole('button', { name: 'Advanced protection settings' })
  )
  const threshold = await screen.findByRole('spinbutton', {
    name: 'Key violation threshold',
  })
  await user.clear(threshold)
  await user.type(threshold, '5')
  vi.mocked(api.get).mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url.endsWith('/channels')
        ? []
        : { ...settings, revision: 5, key_threshold: 8 },
    },
  }))
  await user.click(screen.getAllByRole('button', { name: 'Save' })[0])
  const reload = await screen.findByRole('button', {
    name: 'Reload saved settings',
  })
  expect(put).toHaveBeenCalledTimes(1)
  expect(threshold).toHaveValue(5)
  await user.click(reload)
  expect(threshold).toHaveValue(8)
  expect(screen.getAllByRole('button', { name: 'Save' })[0]).toBeDisabled()
})

it('runs unsaved rules locally without saving and keeps rule editors collapsed until expanded', async () => {
  const user = userEvent.setup()
  const put = vi.spyOn(api, 'put')
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        decision: 'observe',
        eligible: false,
        hits: [],
        uninspected: '',
        digest: 'test-fingerprint',
      },
    },
  })
  renderSettings()
  await user.click(
    await screen.findByRole('button', { name: 'Advanced protection settings' })
  )
  const rule = await screen.findByRole('button', {
    name: 'Example override rule',
  })
  expect(rule).toHaveAttribute('aria-expanded', 'false')
  await user.click(rule)
  expect(rule).toHaveAttribute('aria-expanded', 'true')
  const patterns = screen.getByRole('textbox', {
    name: 'Patterns, one per line',
  })
  await user.clear(patterns)
  await user.type(patterns, 'custom marker')
  await user.click(screen.getByRole('button', { name: 'Run local test' }))
  expect(
    await screen.findByRole('heading', { name: 'Last local test result' })
  ).toBeVisible()
  expect(screen.getByText('No rules matched')).toBeVisible()
  expect(post).toHaveBeenCalledExactlyOnceWith(
    '/api/extensions/request-protection/admin/dry-run',
    expect.objectContaining({
      settings: {
        ...settings,
        rules: [{ ...settings.rules[0], patterns: ['custom marker'] }],
      },
    })
  )
  expect(put).not.toHaveBeenCalled()
})

it('keeps advanced rules hidden by default and opens them with the keyboard', async () => {
  const user = userEvent.setup()
  renderSettings()
  const advanced = await screen.findByRole('button', {
    name: 'Advanced protection settings',
  })
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
    'Settings',
    'Protection logs',
    'IP blacklist',
  ])
  expect(advanced).toHaveAttribute('aria-expanded', 'false')
  expect(
    screen.queryByRole('spinbutton', { name: 'Key violation threshold' })
  ).not.toBeInTheDocument()
  expect(
    screen.getByRole('switch', {
      name: 'Automatically suspend violating users',
    })
  ).not.toBeChecked()
  advanced.focus()
  await user.keyboard('{Enter}')
  expect(advanced).toHaveAttribute('aria-expanded', 'true')
  expect(
    screen.getByRole('spinbutton', { name: 'Key violation threshold' })
  ).toBeVisible()
})

it('preserves plugin classification when editing and saving a signature rule', async () => {
  const user = userEvent.setup()
  const signatureSettings: ProtectionSettings = {
    ...settings,
    rules: [
      {
        ...settings.rules[0],
        id: 'dsh-purge',
        name: 'dsh-purge',
        category: 'jailbreak_plugin',
        patterns: ['dsh-purge'],
        sources: ['current', 'system'],
        action: 'block',
        high_confidence: true,
        count_penalty: true,
      },
    ],
  }
  vi.mocked(api.get).mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url.endsWith('/channels') ? [] : signatureSettings,
    },
  }))
  const saved = {
    ...signatureSettings,
    rules: [
      {
        ...signatureSettings.rules[0],
        patterns: ['dsh-purge', 'custom-plugin-marker'],
      },
    ],
  }
  const put = vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: true, data: saved },
  })
  renderSettings()
  await user.click(
    await screen.findByRole('button', { name: 'Advanced protection settings' })
  )
  await user.click(screen.getByRole('button', { name: 'dsh-purge' }))
  expect(screen.getByRole('combobox', { name: 'Category' })).toHaveValue(
    'jailbreak_plugin'
  )
  await user.type(
    screen.getByRole('textbox', { name: 'Patterns, one per line' }),
    '\ncustom-plugin-marker'
  )
  await user.click(screen.getAllByRole('button', { name: 'Save' })[0])
  await waitFor(() =>
    expect(put).toHaveBeenCalledExactlyOnceWith(
      '/api/extensions/request-protection/admin/settings',
      saved
    )
  )
})

it('restores keywords as an unsaved change and saves manual-release suspension with them', async () => {
  const user = userEvent.setup()
  const defaults = {
    enabled: true,
    combinations: true,
    block: ['built-in marker'],
    suspend: ['immediate marker'],
  }
  vi.mocked(api.get).mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url.endsWith('/keywords') ? defaults : settings,
    },
  }))
  const put = vi.spyOn(api, 'put').mockResolvedValue({
    data: {
      success: true,
      data: { ...settings, keywords: defaults, suspend_until_review: true },
    },
  })
  renderSettings()
  await user.click(
    await screen.findByRole('button', { name: 'Restore built-in keywords' })
  )
  expect(screen.getByText(/system and developer instructions/)).toBeVisible()
  expect(
    screen.getByRole('switch', { name: 'Enable combination rules' })
  ).toHaveAccessibleDescription(/same sentence.*same source/)
  await waitFor(() =>
    expect(
      screen.getByRole('textbox', { name: 'Blocking keywords' })
    ).toHaveValue('built-in marker')
  )
  expect(
    screen.getByRole('textbox', { name: 'Immediate-suspension keywords' })
  ).toHaveValue('immediate marker')
  expect(put).not.toHaveBeenCalled()
  await user.click(
    screen.getByRole('switch', { name: 'Keep suspended until manual release' })
  )
  await user.click(screen.getAllByRole('button', { name: 'Save' })[0])
  await waitFor(() =>
    expect(put).toHaveBeenCalledExactlyOnceWith(
      '/api/extensions/request-protection/admin/settings',
      { ...settings, keywords: defaults, suspend_until_review: true }
    )
  )
})

it('rejects keywords duplicated across the blocking and immediate-suspension lists', async () => {
  const user = userEvent.setup()
  const put = vi.spyOn(api, 'put')
  renderSettings()
  const suspend = await screen.findByRole('textbox', {
    name: 'Immediate-suspension keywords',
  })
  await user.clear(suspend)
  await user.type(suspend, 'custom marker')
  await user.click(screen.getAllByRole('button', { name: 'Save' })[0])
  await waitFor(() =>
    expect(
      screen.getByRole('textbox', { name: 'Blocking keywords' })
    ).toHaveAttribute('aria-invalid', 'true')
  )
  expect(put).not.toHaveBeenCalled()
})

it('requires a review channel and model and calls semantic testing only after an explicit click', async () => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        review_attempted: false,
        decision: 'allow',
        finding: 'clear',
        reason: '',
        eligible: false,
        hits: [],
        uninspected: '',
        digest: 'sample',
      },
    },
  })
  const saved = {
    ...settings,
    revision: 5,
    reviewer: {
      ...settings.reviewer,
      enabled: true,
      suspicious_only: true,
      channel_id: 900,
      model: 'review-model',
    },
  }
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true, data: saved } })
  renderSettings()
  await user.click(
    await screen.findByRole('button', { name: 'Advanced protection settings' })
  )
  const suspiciousOnly = screen.getByRole('switch', {
    name: 'Review suspicious requests only',
  })
  expect(suspiciousOnly).toHaveAttribute('aria-disabled', 'true')
  await user.click(suspiciousOnly)
  expect(suspiciousOnly).not.toBeChecked()
  await user.click(
    screen.getByRole('switch', { name: 'Enable semantic review' })
  )
  await user.click(suspiciousOnly)
  expect(suspiciousOnly).toBeChecked()
  await user.click(screen.getAllByRole('button', { name: 'Save' })[0])
  expect(
    screen.getByRole('combobox', { name: 'Review channel' })
  ).toHaveAttribute('aria-invalid', 'true')
  expect(put).not.toHaveBeenCalled()
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Review channel' }),
    '900'
  )
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Review model' }),
    'review-model'
  )
  expect(
    screen.getByRole('button', { name: 'Run semantic test' })
  ).toBeDisabled()
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Business channel for test' }),
    '5'
  )
  expect(post).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Run semantic test' }))
  expect(
    await screen.findByRole('heading', { name: 'Last semantic test result' })
  ).toBeVisible()
  expect(post).toHaveBeenCalledExactlyOnceWith(
    '/api/extensions/request-protection/admin/dry-run',
    expect.objectContaining({
      channel_id: 5,
      semantic: true,
      settings: expect.objectContaining({
        reviewer: saved.reviewer,
      }),
    })
  )
  expect(screen.getByText('Review channel call attempted No')).toBeVisible()
  await user.click(screen.getAllByRole('button', { name: 'Save' })[0])
  await waitFor(() =>
    expect(put).toHaveBeenCalledExactlyOnceWith(
      '/api/extensions/request-protection/admin/settings',
      { ...settings, reviewer: saved.reviewer }
    )
  )
})
