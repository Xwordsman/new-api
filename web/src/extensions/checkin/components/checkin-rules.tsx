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
import { BookOpen } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import { formatCheckinPayment, formatCheckinReward } from '../lib/format'
import type { CheckinDashboard } from '../types'

export function CheckinRules(props: { data: CheckinDashboard }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const rules = props.data.rules
  const activity = rules.activity
  const requiresRecharge = Number(rules.threshold_amount) > 0
  const amount = (quota: number) => formatCheckinReward(quota, locale)
  const ruleRows = [
    {
      label: t('Daily reward'),
      value:
        rules.reward_mode === 'fixed' ? t('Fixed reward') : t('Random reward'),
    },
    {
      label: t('Recharge threshold'),
      value: requiresRecharge
        ? formatCheckinPayment(rules.threshold_amount, rules.currency, locale)
        : t('No recharge required'),
    },
    ...(requiresRecharge
      ? [
          {
            label: t('Eligible recharge period'),
            value:
              rules.recharge_mode === 'lifetime'
                ? t('Lifetime net recharge')
                : t('Past {{days}} days', {
                    days: formatNumber(rules.lookback_days, locale),
                  }),
          },
          {
            label: t('Qualification duration'),
            value:
              rules.eligibility_days === 0
                ? t('No expiry')
                : t('{{days}} days', {
                    days: formatNumber(rules.eligibility_days, locale),
                  }),
          },
        ]
      : []),
    ...(activity?.enabled && activity.requests && activity.spend
      ? [
          {
            label: t('Daily activity requirements'),
            value: activity.require_both
              ? t('Meet both requirements')
              : t('Meet either requirement'),
          },
        ]
      : []),
    ...(activity?.enabled && activity.requests
      ? [
          {
            label: t('Daily valid requests'),
            value: formatNumber(activity.min_requests, locale),
          },
        ]
      : []),
    ...(activity?.enabled && activity.spend
      ? [
          {
            label: t('Daily eligible spend'),
            value: amount(activity.min_spend_quota),
          },
        ]
      : []),
    {
      label: t('Monthly reward cap'),
      value:
        rules.monthly_cap_quota === 0
          ? t('Unlimited')
          : amount(rules.monthly_cap_quota),
    },
    {
      label: t('Lifetime reward cap'),
      value:
        rules.lifetime_cap_quota === 0
          ? t('Unlimited')
          : amount(rules.lifetime_cap_quota),
    },
    {
      label: t('Daily site budget'),
      value:
        rules.daily_budget_quota === 0
          ? t('Unlimited')
          : amount(rules.daily_budget_quota),
    },
  ]

  return (
    <Dialog
      title={t('Check-in rules')}
      trigger={
        <Button variant='outline' size='sm'>
          <BookOpen aria-hidden='true' />
          {t('Check-in rules')}
        </Button>
      }
      bodyClassName='space-y-4'
      contentClassName='sm:max-w-lg'
    >
      <dl className='divide-y'>
        {ruleRows.map((row) => (
          <div
            key={row.label}
            className='flex items-start justify-between gap-4 py-3 first:pt-0'
          >
            <dt className='text-muted-foreground text-xs'>{row.label}</dt>
            <dd className='text-right text-sm font-medium tabular-nums'>
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
      <div className='text-muted-foreground space-y-2 text-xs leading-6'>
        {activity?.enabled && (
          <p>
            {t(
              'Only successful API requests with a net wallet charge count. The per-request minimum only applies to the request count.'
            )}
            {activity.requests && activity.min_request_quota > 0 && (
              <>
                {' '}
                {t('Each counted request must cost at least {{amount}}.', {
                  amount: amount(activity.min_request_quota),
                })}
              </>
            )}
          </p>
        )}
        <p>
          {t(
            'Checked dates show the reward credited to your wallet. Missed days cannot be claimed later.'
          )}
        </p>
        {requiresRecharge ? (
          <>
            <p>
              {t(
                'Verified payments and the sale value of redeemed codes count after refunds. Gifts and administrator balance adjustments are excluded.'
              )}
            </p>
            <p>
              {rules.include_subscriptions
                ? t(
                    'Verified subscription payments also count toward qualification.'
                  )
                : t('Subscription payments do not count toward qualification.')}
            </p>
            {rules.eligibility_days > 0 && (
              <p>
                {rules.renew_on_recharge
                  ? t(
                      'A new qualifying recharge renews the qualification period.'
                    )
                  : t(
                      'Later recharges do not extend the qualification period.'
                    )}
              </p>
            )}
          </>
        ) : (
          <p>
            {t(
              'A zero recharge threshold removes recharge and qualification expiry requirements. Other checks still apply.'
            )}
          </p>
        )}
        {rules.follow_registration_risk && (
          <p>
            {t(
              'Accounts under registration risk review cannot claim check-in rewards until cleared.'
            )}
          </p>
        )}
        <p>
          {t('Next reset: {{date}}', {
            date: new Intl.DateTimeFormat(locale, {
              dateStyle: 'medium',
              timeStyle: 'short',
              timeZone: props.data.timezone,
            }).format(props.data.next_reset_at * 1000),
          })}
        </p>
      </div>
    </Dialog>
  )
}
