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

it('requires confirmation for takeover and retains the policy across tabs', async () => {
  const user = userEvent.setup()
  const client = createAppQueryClient()
  const updated = { ...settings, mode: 'enforce', revision: 4 }
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url.endsWith('/overview')
        ? {
            queue: { pending: 0, running: 0, dropped: 0 },
            days: [],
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
  await user.click(await screen.findByRole('tab', { name: 'Settings' }))
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Mode' }),
    'enforce'
  )
  await user.click(screen.getByRole('tab', { name: 'Protection policy' }))
  expect(screen.getByRole('spinbutton', { name: 'Confidence' })).toHaveValue(
    0.95
  )
  await user.click(screen.getByRole('button', { name: 'Save' }))
  const confirm = await screen.findByRole('button', { name: 'Continue' })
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
