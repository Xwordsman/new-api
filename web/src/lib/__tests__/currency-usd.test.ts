import { afterEach, expect, test } from 'vitest'

import { toIntlLocale } from '@/i18n/languages'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { formatCNYAmount, formatUSDAmount } from '../currency'

const initialConfig = useSystemConfigStore.getState()

afterEach(() => {
  useSystemConfigStore.setState(initialConfig)
})

test.each([
  ['zhCN', '$1,234.567891'],
  ['zhTW', '$1,234.567891'],
  ['en', '$1,234.567891'],
  ['fr', '1\u202f234,567891\u00a0$'],
  ['ru', '1\u00a0234,567891\u00a0$'],
  ['ja', '$1,234.567891'],
  ['vi', '1.234,567891\u00a0$'],
])('fixed USD rewards preserve six decimals for %s', (language, expected) => {
  expect(
    formatUSDAmount(1234.567891, {
      digitsLarge: 6,
      digitsSmall: 6,
      abbreviate: false,
      locale: toIntlLocale(language),
    })
  ).toBe(expected)
})

test('invalid interface language falls back to the runtime locale', () => {
  expect(formatCNYAmount(1.25, toIntlLocale('invalid_locale_!'))).toBe(
    formatCNYAmount(1.25)
  )
  expect(
    formatUSDAmount(1.25, { locale: toIntlLocale('invalid_locale_!') })
  ).toBe(formatUSDAmount(1.25))
})

test.each([
  ['zhCN', '¥1,234.56'],
  ['zhTW', '¥1,234.56'],
  ['en', '¥1,234.56'],
  ['fr', '1 234,56 ¥'],
  ['ru', '1 234,56 ¥'],
  ['ja', '￥1,234.56'],
  ['vi', '1.234,56 ¥'],
])('CNY order totals use the payment currency for %s', (language, expected) => {
  expect(formatCNYAmount(1234.56, toIntlLocale(language))).toBe(expected)
})

test('site display currency and exchange rate never change fixed USD rewards', () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...initialConfig.config.currency,
      quotaDisplayType: 'CNY',
      usdExchangeRate: 7,
    },
  })
  expect(formatUSDAmount(1, { locale: 'en-US' })).toBe('$1')
  expect(formatUSDAmount(Infinity)).toBe('-')
})
