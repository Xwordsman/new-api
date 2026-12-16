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
import {
  CalendarCheck,
  CalendarDays,
  Check,
  CircleCheck,
  Clock3,
  Coins,
  Gift,
  Sparkle,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { RechargeProgress, RewardSummary } from '@/components/reward-summary'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import { formatCheckinPayment, formatCheckinReward } from '../lib/format'
import type { CheckinDashboard } from '../types'

export function CheckinEligibility({
  data,
  pending,
  claiming,
  onClaim,
}: {
  data: CheckinDashboard
  pending: boolean
  claiming: boolean
  onClaim: () => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { eligibility, rules, stats, checked_in_today: checked } = data
  const threshold = Number(rules.threshold_amount)
  const payment = (amount: string) =>
    formatCheckinPayment(amount, eligibility.currency, locale)
  const reward = (quota: number) => formatCheckinReward(quota, locale)
  const dateTime = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: data.timezone,
  })
  const today =
    checked &&
    data.records?.find((record) => record.checkin_date === data.today)
  const blockedReason = data.claim_reason || eligibility.reason
  let label =
    rules.reward_mode === 'fixed' ? t('Fixed reward') : t('Random reward')
  let amount = reward(rules.reward_min_quota)
  if (today) {
    label = t("Today's reward")
    amount = `+${reward(today.quota_awarded)}`
  } else if (
    rules.reward_mode === 'random' &&
    rules.reward_max_quota !== rules.reward_min_quota
  ) {
    amount += ` – ${reward(rules.reward_max_quota)}`
  }
  let buttonLabel = t('Check in now')
  if (checked) buttonLabel = t('Checked in')
  else if (claiming) buttonLabel = t('Checking in...')

  return (
    <RewardSummary
      walletLabel={eligibility.eligible ? t('Recharge') : t('Go to wallet')}
      stats={[
        {
          title: t('Check-ins this month'),
          value: formatNumber(stats.month_checkins, locale),
          icon: CalendarDays,
          color: 'text-chart-1',
        },
        {
          title: t('Rewards this month'),
          value: reward(stats.month_quota),
          icon: Gift,
          color: 'text-chart-3',
        },
        {
          title: t('Total check-ins'),
          value: formatNumber(stats.total_checkins, locale),
          icon: CalendarCheck,
          color: 'text-chart-1',
        },
        {
          title: t('Total earned'),
          value: reward(stats.total_quota),
          icon: Coins,
          color: 'text-chart-2',
        },
      ]}
      banner={
        <>
          <div
            role='group'
            aria-label={label}
            aria-live='polite'
            className='max-w-[74%]'
          >
            <p className='font-medium'>{label}</p>
            <p className='font-metric mt-1 text-2xl font-semibold wrap-anywhere tabular-nums @sm/summary:text-4xl'>
              {amount}
            </p>
          </div>
          <Button
            onClick={onClaim}
            disabled={!data.claimable || checked || pending}
            size='lg'
            className='mt-4 h-10 min-w-32 bg-white px-5 font-semibold text-indigo-700 shadow-sm hover:bg-indigo-50 focus-visible:ring-white disabled:opacity-80'
          >
            {checked ? (
              <Check aria-hidden='true' />
            ) : (
              <CalendarCheck aria-hidden='true' />
            )}
            {buttonLabel}
          </Button>
          <div
            aria-hidden='true'
            className='absolute end-[7%] top-1/2 -z-10 -translate-y-1/2'
          >
            <Gift
              className='size-16 -rotate-12 fill-white/20 text-white/90 @sm/summary:size-24'
              strokeWidth={1.2}
            />
            <Sparkle className='absolute -end-2 -top-1 size-5 fill-white' />
            <Sparkle className='absolute -start-4 bottom-3 size-3 fill-white/80' />
          </div>
        </>
      }
    >
      <div className='space-y-3'>
        {threshold > 0 ? (
          <RechargeProgress
            label={t('Verified net recharge')}
            value={(Number(eligibility.qualified_amount) / threshold) * 100}
            current={payment(eligibility.qualified_amount)}
            threshold={payment(rules.threshold_amount)}
          />
        ) : (
          <p className='font-medium'>{t('No recharge required')}</p>
        )}
        <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs'>
          {blockedReason ? (
            <p role='status'>{t(blockedReason)}</p>
          ) : (
            eligibility.eligible && (
              <p className='flex items-center gap-1.5 text-teal-700 dark:text-teal-300'>
                <CircleCheck className='size-4' aria-hidden='true' />
                {t('Your check-in qualification is active')}
              </p>
            )
          )}
          {threshold > 0 && Number(eligibility.remaining_amount) > 0 && (
            <p>
              {t('Recharge {{amount}} more to reach the check-in threshold.', {
                amount: payment(eligibility.remaining_amount),
              })}
            </p>
          )}
          {threshold > 0 && eligibility.expires_at > 0 && (
            <p>
              {t('Qualification expires: {{date}}', {
                date: dateTime.format(eligibility.expires_at * 1000),
              })}
            </p>
          )}
          {checked && (
            <p className='flex items-center gap-1.5'>
              <Clock3 className='size-3.5' aria-hidden='true' />
              {t('Next reset: {{date}}', {
                date: dateTime.format(data.next_reset_at * 1000),
              })}
            </p>
          )}
        </div>
      </div>
    </RewardSummary>
  )
}
