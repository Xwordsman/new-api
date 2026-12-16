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
import { act, cleanup, render, screen } from '@testing-library/react'
import i18next from 'i18next'
import { afterEach, expect, test, vi } from 'vitest'

import { toIntlLocale } from '@/i18n/languages'
import zh from '@/i18n/locales/zh.json'

import { RewardCalendar } from '../components/reward-calendar'
import { formatCheckinPayment, formatCheckinReward } from '../lib/format'
import { checkinDashboard } from './fixtures'

afterEach(async () => {
  cleanup()
  await i18next.changeLanguage('en')
})

test.each([
  ['zhCN', 'US$1,234.567891'],
  ['zhTW', 'US$1,234.567891'],
  ['en', '$1,234.567891'],
  ['fr', '1\u202f234,567891\u00a0$US'],
  ['ru', '1\u00a0234,567891\u00a0$'],
  ['ja', '$1,234.567891'],
  ['vi', '1.234,567891\u00a0US$'],
])(
  'payment amounts preserve six decimals for the %s interface language',
  (language, expected) => {
    expect(
      formatCheckinPayment('1234.567891', 'USD', toIntlLocale(language))
    ).toBe(expected)
  }
)

test.each([
  ['zhCN', '$0.000002'],
  ['zhTW', '$0.000002'],
  ['en', '$0.000002'],
  ['fr', '0,000002\u00a0$'],
  ['ru', '0,000002\u00a0$'],
  ['ja', '$0.000002'],
  ['vi', '0,000002\u00a0$'],
])(
  'a single quota unit keeps its full reward value in %s',
  (language, expected) => {
    expect(formatCheckinReward(1, toIntlLocale(language))).toBe(expected)
  }
)

test('an invalid interface language falls back without losing the payment or reward amount', () => {
  const locale = toIntlLocale('invalid_locale_!')
  expect(formatCheckinReward(1, locale)).toBe(formatCheckinReward(1, undefined))
  expect(formatCheckinPayment('1234.567891', 'USD', locale)).toBe(
    formatCheckinPayment('1234.567891', 'USD', undefined)
  )
})

test('switching interface language updates the calendar caption and reward accessibility labels', async () => {
  i18next.addResourceBundle('zhCN', 'translation', zh.translation, true, true)
  render(
    <RewardCalendar
      data={checkinDashboard}
      onMonthChange={vi.fn()}
      loading={false}
    />
  )
  expect(screen.getByText('November 2026')).toBeVisible()
  expect(
    screen.getByLabelText('Check-in on November 11, 2026: $0.01')
  ).toBeVisible()
  await act(() => i18next.changeLanguage('zhCN'))
  expect(screen.getByText('2026年11月')).toBeVisible()
  expect(screen.getByLabelText(/2026年11月11日.*0\.01/)).toBeVisible()
  expect(
    screen.queryByLabelText('Check-in on November 11, 2026: $0.01')
  ).not.toBeInTheDocument()
})
