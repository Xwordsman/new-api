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
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { ThemeSwitch } from '@/components/theme-switch'
import { api } from '@/lib/api'

import type { NewYearSchedule } from '../context'
import { NewYearThemeSettingsPage } from '../settings-page'
import { NewYearThemeProvider } from '../theme'

let client: QueryClient

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

afterEach(() => {
  cleanup()
  client.clear()
  localStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function renderTheme(schedule: NewYearSchedule | null) {
  client.setQueryData(['status'], { new_year_theme: schedule })
  return render(
    <QueryClientProvider client={client}>
      <NewYearThemeProvider>
        <ThemeSwitch />
        <NewYearThemeSettingsPage />
      </NewYearThemeProvider>
    </QueryClientProvider>
  )
}

test('an open page enters and leaves the theme at the Beijing schedule boundaries', () => {
  vi.useFakeTimers()
  const start = Date.parse('2026-12-31T00:00:00+08:00')
  vi.setSystemTime(start - 1000)
  renderTheme({
    enabled: true,
    starts_at: start / 1000,
    ends_at: start / 1000 + 60,
  })
  expect(screen.getByText('Scheduled')).toBeVisible()
  expect(document.documentElement).not.toHaveAttribute('data-new-year')
  act(() => vi.advanceTimersByTime(1000))
  expect(document.documentElement).toHaveAttribute('data-new-year', '2027')
  expect(screen.getByText('Active')).toBeVisible()
  act(() => vi.advanceTimersByTime(60_000))
  expect(screen.getByText('Expired')).toBeVisible()
  expect(document.documentElement).not.toHaveAttribute('data-new-year')
})

test('hiding decorations on this device survives a reload without disabling the site theme', async () => {
  const now = Math.floor(Date.now() / 1000)
  const schedule = { enabled: true, starts_at: now - 60, ends_at: now + 600 }
  const user = userEvent.setup()
  const view = renderTheme(schedule)
  await user.click(screen.getByRole('button', { name: 'Toggle theme' }))
  await user.click(
    await screen.findByRole('menuitemcheckbox', { name: 'New Year theme' })
  )
  expect(document.documentElement).not.toHaveAttribute('data-new-year')
  view.unmount()
  renderTheme(schedule)
  expect(screen.getByText('Active')).toBeVisible()
  expect(document.documentElement).not.toHaveAttribute('data-new-year')
  await user.click(screen.getByRole('button', { name: 'Toggle theme' }))
  await user.click(
    await screen.findByRole('menuitemcheckbox', { name: 'New Year theme' })
  )
  expect(document.documentElement).toHaveAttribute('data-new-year')
})

test('the site switch saves one schedule and refreshes decorations without a reload', async () => {
  const now = Math.floor(Date.now() / 1000)
  const schedule = { enabled: true, starts_at: now - 60, ends_at: now + 600 }
  const disabled = { ...schedule, enabled: false }
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { new_year_theme: disabled } },
  })
  const user = userEvent.setup()
  renderTheme(schedule)
  expect(document.documentElement).toHaveAttribute('data-new-year')
  await user.click(
    screen.getByRole('switch', { name: 'Enable New Year theme' })
  )
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(document.documentElement).not.toHaveAttribute('data-new-year')
  )
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'NewYearTheme',
    value: JSON.stringify(disabled),
  })
  expect(screen.getByText('Disabled')).toBeVisible()
})

test('a site without a schedule starts disabled and cannot save an empty date', async () => {
  const user = userEvent.setup()
  renderTheme(null)
  expect(
    screen.getByRole('switch', { name: 'Enable New Year theme' })
  ).not.toBeChecked()
  expect(document.documentElement).not.toHaveAttribute('data-new-year')
  await user.click(screen.getAllByRole('button', { name: /Clear/ })[0])
  expect(screen.getByRole('alert')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
})
