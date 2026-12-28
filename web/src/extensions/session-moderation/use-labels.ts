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
import { useTranslation } from 'react-i18next'

import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

export function useLabels() {
  const { t, i18n } = useTranslation()
  const number = (v: number) => formatNumber(v, toIntlLocale(i18n.language))
  const labels: Record<string, string> = {
    off: t('Legacy protection'),
    shadow: t('Shadow comparison'),
    enforce: t('Session enforcement'),
    observe: t('Observe'),
    record: t('Record only'),
    block: t('Block'),
    block_after: t('Block after threshold'),
    low: t('Low'),
    medium: t('Medium'),
    high: t('High'),
    critical: t('Critical'),
    balanced: t('Balanced'),
    public_strict: t('Strict'),
    cn_sensitive: t('Chinese context'),
    anti_fraud: t('Fraud prevention'),
    minimal: t('Minimal'),
    custom: t('Custom'),
    minors: t('Child sexual exploitation'),
    terrorism: t('Terrorism'),
    bio: t('Biological risk'),
    chemical: t('Chemical and mass harm'),
    attack: t('Malicious cyberattacks'),
    fraud: t('Fraud prevention'),
    jailbreak: t('Jailbreak and safety bypass'),
    theft: t('Prompt and privacy theft'),
    violence: t('Violence'),
    hate: t('Hate'),
    harassment: t('Harassment'),
    adult: t('Adult content'),
    self_harm: t('Self-harm'),
    other: t('Other'),
    token: t('API Key'),
    session: t('Session'),
    unsafe: t('Clear violation'),
    uncertain: t('Intent is uncertain'),
    uninspected: t('Not checked'),
    exempt: t('Exempt'),
    rate_limited: t('Rate limited'),
  }
  const options = (values: string[]) =>
    values.map((value) => ({ value, label: labels[value] ?? value }))
  return { number, labels, options }
}
