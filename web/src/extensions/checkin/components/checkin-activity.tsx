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

import { RechargeProgress } from '@/components/reward-summary'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import { formatCheckinReward } from '../lib/format'
import type { CheckinDashboard } from '../types'

export function CheckinActivity({ data }: { data: CheckinDashboard }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const rules = data.rules.activity
  const progress = data.activity
  if (!rules?.enabled || data.checked_in_today) return null

  return (
    <div className='space-y-3'>
      {rules.requests && rules.spend && (
        <p className='text-sm font-medium'>
          {rules.require_both
            ? t('Meet both requirements')
            : t('Meet either requirement')}
        </p>
      )}
      {rules.requests && (
        <div className='space-y-1.5'>
          <RechargeProgress
            label={t('Daily valid requests')}
            value={(progress.requests / rules.min_requests) * 100}
            current={formatNumber(progress.requests, locale)}
            threshold={formatNumber(rules.min_requests, locale)}
          />
          <p className='text-muted-foreground text-xs'>
            {rules.min_request_quota > 0
              ? t('Each counted request must cost at least {{amount}}.', {
                  amount: formatCheckinReward(rules.min_request_quota, locale),
                })
              : t('Only successful requests with a wallet charge count.')}
          </p>
        </div>
      )}
      {rules.spend && (
        <RechargeProgress
          label={t('Daily eligible spend')}
          value={(progress.spend_quota / rules.min_spend_quota) * 100}
          current={formatCheckinReward(progress.spend_quota, locale)}
          threshold={formatCheckinReward(rules.min_spend_quota, locale)}
        />
      )}
    </div>
  )
}
