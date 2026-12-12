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
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { afterEach, expect, test, vi } from 'vitest'

import { toIntlLocale } from '@/i18n/languages'

import type { EventData } from '../api'
import { EventView } from '../event-view'
import { campaignSchema, newCampaign } from '../schema'

const start = Date.parse('2026-12-12T00:00:00+08:00')
const end = Date.parse('2026-12-14T00:00:00+08:00')

function offer(): EventData {
  return {
    event: { ...newCampaign(i18next.t, true, start), state: 'published' },
    now: start / 1000,
    revision: 3,
    store_enabled: true,
    groups: [],
  }
}

afterEach(async () => {
  vi.useRealTimers()
  await i18next.changeLanguage('en')
})

test('Double 12 covers two Beijing calendar days and rolls forward on expiry', () => {
  const event = newCampaign(i18next.t, true, end - 1)
  expect(event.starts_at).toBe(start / 1000)
  expect(event.ends_at).toBe(end / 1000)
  expect(newCampaign(i18next.t, true, end).slug).toBe('1212-2027')
  expect(event.tiers.map((tier) => tier.amount + tier.bonus)).toEqual([
    53, 107, 215, 540, 1085, 2180,
  ])
  expect(campaignSchema.safeParse(event).success).toBe(true)
  for (const url of [
    'http://shop.example',
    'https://a@shop.example',
    'javascript:alert(1)',
    'https:///bad',
  ]) {
    event.tiers[0].url = url
    expect(campaignSchema.safeParse(event).success).toBe(false)
  }
})

test('changing the tier updates the expected credit and revision-bound purchase link', async () => {
  const user = userEvent.setup()
  const data = offer()
  const { rerender } = render(<EventView data={data} receivedAt={Date.now()} />)
  expect(screen.getByText('$215')).toBeVisible()
  expect(screen.getByText('Bonus 7.5%')).toBeVisible()
  expect(screen.getByText('9%')).toBeVisible()
  const tier = screen.getByRole('button', { name: /¥500/ })
  tier.focus()
  await user.keyboard('{Enter}')
  expect(tier).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByText('$540')).toBeVisible()
  expect(screen.getByText('Bonus 8%')).toBeVisible()
  expect(screen.getByText('Buy a code').closest('a')).toHaveAttribute(
    'href',
    '/api/extensions/events/buy/1212-2026/500?revision=3'
  )
  expect(screen.getByText('Redeem in wallet').closest('a')).toHaveAttribute(
    'href',
    '/wallet'
  )
  rerender(
    <EventView
      data={{ ...data, store_enabled: false }}
      receivedAt={Date.now()}
    />
  )
  expect(
    screen.getByRole('button', { name: 'Store unavailable' })
  ).toBeDisabled()
})

test('the purchase action expires on server time even if the next request is delayed', () => {
  vi.useFakeTimers()
  vi.setSystemTime(start)
  const data = offer()
  data.now = data.event.ends_at - 1
  render(<EventView data={data} receivedAt={Date.now()} />)
  expect(screen.getByRole('timer')).toHaveTextContent('00:00:01')
  act(() => {
    vi.advanceTimersByTime(1000)
  })
  expect(screen.queryByText('Buy a code')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Event ended' })).toBeDisabled()
  expect(screen.queryByRole('timer')).not.toBeInTheDocument()
})

test('group offers respond to locale changes and only show supplied account multipliers', async () => {
  const data = offer()
  data.groups = [
    {
      name: 'standard',
      label: '',
      factor: 0.75,
      until: end / 1000,
      next: { starts_at: end / 1000, ends_at: 0, factor: 0.9 },
    },
  ]
  const { rerender } = render(<EventView data={data} receivedAt={Date.now()} />)
  expect(screen.getByText('Sign in to see your multiplier')).toBeVisible()
  expect(screen.getByText('Save 25%')).toBeVisible()
  expect(screen.getByText(/Next offer/)).toHaveTextContent('Save 10%')
  data.groups[0].ratio = 2
  rerender(<EventView data={data} receivedAt={Date.now()} />)
  for (const language of [
    'zhCN',
    'zhTW',
    'fr',
    'ru',
    'ja',
    'vi',
    'en',
    'invalid_locale',
  ]) {
    await act(async () => {
      await i18next.changeLanguage(language)
    })
    const locale = toIntlLocale(language)
    expect(
      screen.getByText(`${new Intl.NumberFormat(locale).format(1.5)}×`)
    ).toBeVisible()
  }
})
