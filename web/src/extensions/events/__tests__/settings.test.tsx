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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { createAppQueryClient } from '@/lib/query-client'

import type { EventSettings } from '../api'
import { newCampaign } from '../schema'
import { EventSettingsPage } from '../settings-page'

afterEach(() => vi.restoreAllMocks())

test('New Year preview is isolated and publication preserves existing events', async () => {
  const client = createAppQueryClient()
  const user = userEvent.setup()
  const start = Date.parse('2027-01-01T00:00:00+08:00') / 1000
  const existing = newCampaign(i18next.t, true, start * 1000)
  const data = {
    now: start - 10,
    groups: [],
    store_enabled: true,
    settings: { revision: 4, events: [existing] },
    new_year_event: {
      ...existing,
      slug: 'new-year-2027',
      state: 'published',
      starts_at: start,
      ends_at: start + 3 * 86400,
    },
  }
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data } })
  const enabled = { ...data.settings, new_year: true }
  vi.spyOn(api, 'put').mockResolvedValue({
    data: {
      success: true,
      data: { ...data, settings: { ...enabled, revision: 5 } },
    },
  })
  render(
    <QueryClientProvider client={client}>
      <EventSettingsPage />
    </QueryClientProvider>
  )
  await user.click(await screen.findByRole('button', { name: 'Preview' }))
  expect(screen.getByRole('button', { name: 'Invite friends' })).toBeDisabled()
  expect(screen.getByText('Buy a code').closest('a')).not.toHaveAttribute(
    'href'
  )
  expect(api.get).toHaveBeenCalledTimes(1)
  await user.click(screen.getByRole('button', { name: 'Publish event' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(api.put).not.toHaveBeenCalled()
  await user.click(
    within(dialog).getByRole('button', { name: 'Publish event' })
  )
  expect(
    await screen.findByRole('button', { name: 'Take offline' })
  ).toBeVisible()
  expect(api.put).toHaveBeenCalledWith(
    '/api/extensions/events/admin/settings',
    enabled
  )
  client.clear()
})

test('the editor previews safely, saves a draft, confirms publishing and duplicates into a fresh URL', async () => {
  const client = createAppQueryClient()
  const user = userEvent.setup()
  const empty = {
    now: Date.parse('2026-12-12T00:00:00+08:00') / 1000,
    settings: { revision: 0, events: [] },
    groups: [],
    store_enabled: true,
  }
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: empty },
  })
  vi.spyOn(api, 'put').mockImplementation(async (_url, body) => {
    const settings = body as EventSettings
    return {
      data: {
        success: true,
        data: {
          ...empty,
          settings: { ...settings, revision: settings.revision + 1 },
        },
      },
    }
  })
  render(
    <QueryClientProvider client={client}>
      <EventSettingsPage />
    </QueryClientProvider>
  )
  await user.click(
    await screen.findByRole('button', { name: 'Double 12 template' })
  )
  await user.click(screen.getByRole('tab', { name: 'Mobile' }))
  expect(screen.getByRole('button', { name: 'Buy a code' })).toBeDisabled()
  await user.click(screen.getByRole('tab', { name: 'Top-up bonuses' }))
  const bonus = screen.getAllByRole('spinbutton', { name: /Bonus/ })[2]
  await user.clear(bonus)
  await user.type(bonus, '16')
  expect(screen.getByText('$216')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Draft')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  await user.click(screen.getByRole('button', { name: 'Publish event' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(api.put).toHaveBeenCalledTimes(1)
  await user.click(
    within(dialog).getByRole('button', { name: 'Publish event' })
  )
  expect(
    await screen.findByRole('button', { name: 'Take offline' })
  ).toBeVisible()
  expect(api.put).toHaveBeenLastCalledWith(
    '/api/extensions/events/admin/settings',
    {
      revision: 1,
      events: [
        expect.objectContaining({
          state: 'published',
          tiers: expect.arrayContaining([
            expect.objectContaining({ amount: 200, bonus: 16 }),
          ]),
        }),
      ],
    }
  )
  await user.click(screen.getByRole('button', { name: 'Duplicate event' }))
  expect(screen.getByRole('textbox', { name: '/events/' })).toHaveValue('')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(api.put).toHaveBeenCalledTimes(2)
  client.clear()
})
