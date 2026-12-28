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
import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { createAppQueryClient } from '@/lib/query-client'

import type { Settings } from '../api'
import { SessionModerationSettingsPage } from '../settings-page'

const settings: Settings = {
  revision: 3,
  mode: 'shadow',
  external: false,
  channel: 0,
  model: '',
  api: 'chat_completions',
  timeout: 10,
  workers: 4,
  capacity: 200,
  first: 5,
  interval: 20,
  max_interval: 200,
  sync_risk: false,
  system_action: false,
  template: 'balanced',
  instructions: '',
  targets: '',
  rules: {
    bio: {
      action: 'block_after',
      severity: 'high',
      confidence: 0.95,
      alert: true,
    },
  },
  keywords: ['ordinary'],
  priority: ['priority'],
  match: true,
  threshold: 3,
  window_hours: 24,
  refusals: 3,
  key_refusals: 6,
  window_minutes: 10,
  hold_minutes: 30,
  exempt: [42],
  retention: 30,
  store_excerpts: false,
  notify_user: false,
  notify_admin: true,
  daily_limit: 3,
}

afterEach(() => {
  vi.restoreAllMocks()
})

it('uses independent modes and confirms enforcement across tabs', async () => {
  const user = userEvent.setup()
  const client = createAppQueryClient()
  const updated = { ...settings, mode: 'enforce', revision: 4 }
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url.endsWith('/overview')
        ? {
            queue: { pending: 0, running: 0, dropped: 0 },
            days: [
              {
                day: 86400,
                reviews: 2,
                refusals: 1,
                risks: 1,
                tokens: 60,
                old_only: 1,
                new_only: 1,
              },
            ],
            timings: [],
          }
        : settings,
    },
  }))
  const save = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true, data: updated } })
  render(
    <QueryClientProvider client={client}>
      <SessionModerationSettingsPage />
    </QueryClientProvider>
  )
  await screen.findByText('1970-01-02')
  expect(screen.queryByText(/legacy/i)).not.toBeInTheDocument()
  await user.click(await screen.findByRole('tab', { name: 'Settings' }))
  const mode = screen.getByRole('combobox', {
    name: 'Mode',
  }) as HTMLSelectElement
  expect(Array.from(mode.options, (option) => option.text)).toEqual([
    'Off',
    'Observe only',
    'Enforce rules',
  ])
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Mode' }),
    'enforce'
  )
  await user.click(screen.getByRole('tab', { name: 'Moderation policy' }))
  expect(screen.getByRole('spinbutton', { name: 'Confidence' })).toHaveValue(
    0.95
  )
  await user.click(screen.getByRole('button', { name: 'Save' }))
  const confirm = await screen.findByRole('button', { name: 'Continue' })
  expect(screen.getByRole('alertdialog')).toHaveTextContent('Enforce rules')
  expect(screen.getByRole('alertdialog')).not.toHaveTextContent(/legacy/i)
  expect(save).not.toHaveBeenCalled()
  await user.click(confirm)
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      '/api/extensions/session-moderation/admin/settings',
      { ...settings, mode: 'enforce' }
    )
  )
  client.clear()
})

it('loads records and review channels only through session moderation', async () => {
  const client = createAppQueryClient()
  const user = userEvent.setup()
  const base = '/api/extensions/session-moderation/admin'
  const responses: Record<string, unknown> = {
    [`${base}/settings`]: settings,
    [`${base}/overview`]: {
      queue: { pending: 0, running: 0, dropped: 0 },
      days: [],
      timings: [],
    },
    [`${base}/channels`]: [
      { id: 5, name: 'Reviewer', type: 1, models: 'sample' },
    ],
    [`${base}/records`]: [
      {
        id: 7,
        created: 86400,
        request_id: 'session-123',
        mode: 'shadow',
        action: 'allow',
        verdict: 'allow',
        old_decision: 'previous-result',
      },
    ],
  }
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: { success: true, data: responses[url] },
  }))
  render(
    <QueryClientProvider client={client}>
      <SessionModerationSettingsPage />
    </QueryClientProvider>
  )
  await user.click(
    await screen.findByRole('tab', { name: 'Moderation records' })
  )
  await screen.findByText('session-123')
  expect(screen.queryByText('previous-result')).not.toBeInTheDocument()
  await user.click(screen.getByRole('tab', { name: 'Settings' }))
  await user.click(
    screen.getByRole('switch', { name: 'Enable semantic review' })
  )
  await screen.findByRole('option', { name: 'Reviewer (#5)' })
  expect(get.mock.calls.every(([url]) => url.startsWith(`${base}/`))).toBe(true)
  client.clear()
})
