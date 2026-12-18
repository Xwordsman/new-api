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
import { Coins, Sparkle, Ticket, TicketCheck, Tickets } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { RechargeProgress, RewardSummary } from '@/components/reward-summary'
import { StatCardValue } from '@/components/stat-card-value'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatNumber } from '@/lib/format'

import type { DrawDashboard, DrawRecord } from '../types'
import { BatchDetails } from './batch-details'

export function DrawSummary({
  data,
  record,
}: {
  data: DrawDashboard
  record?: DrawRecord
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { account, rules, remaining_attempts } = data
  const available = formatNumber(remaining_attempts, locale)
  const reward =
    record &&
    formatQuotaWithCurrency(record.quota_awarded, { locale, abbreviate: false })
  // The recharge rule has its own currency, independent of the wallet display.
  const payment = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: rules.currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 0,
    maximumFractionDigits: 6,
  })
  const threshold = Number(rules.threshold_amount)
  const spend = rules.recharge_mode === 'spend'
  const remaining = Number(data.remaining_amount)
  const principal = Number(data.available_principal ?? 0)
  const amount = payment.format(remaining)
  let nextChance: string
  if (!spend) {
    nextChance = t('Recharge {{amount}} more to earn 1 draw chance.', {
      amount,
    })
  } else if (principal < remaining) {
    nextChance = t(
      'Recharge at least {{topup}}, then spend {{amount}} to earn 1 draw chance.',
      { topup: payment.format(remaining - principal), amount }
    )
  } else {
    nextChance = t('Spend {{amount}} more to earn 1 draw chance.', { amount })
  }
  const current = Number(data.qualified_amount)
  const progress = threshold > 0 ? (current / threshold) * 100 : 0
  const stats = [
    {
      title: t('Total chances earned'),
      value: formatNumber(account.spent_chances + remaining_attempts, locale),
      icon: Tickets,
      color: 'text-chart-1',
    },
    {
      title: t('Available draw chances'),
      value: available,
      icon: TicketCheck,
      color: 'text-chart-3',
    },
    {
      title: t('Total earned'),
      value: formatQuotaWithCurrency(account.total_quota, {
        locale,
        abbreviate: false,
      }),
      icon: Coins,
      color: 'text-chart-2',
    },
  ]

  return (
    <RewardSummary
      stats={stats}
      banner={
        <>
          <p className='font-medium'>{t('Draws available')}</p>
          <StatCardValue
            className='mt-2 max-w-[70%] text-5xl font-semibold text-white sm:text-5xl'
            value={available}
          />
          {(rules.enabled || record) && data.reason && (
            <p role='status' className='mt-2 max-w-[65%] text-sm wrap-anywhere'>
              {t(data.reason)}
            </p>
          )}
          <div
            aria-hidden='true'
            className='absolute end-[6%] top-1/2 -z-10 -translate-y-1/2 @max-xs/summary:origin-right @max-xs/summary:scale-65'
          >
            <Ticket
              className='absolute -start-4 -top-2 size-24 -rotate-35 fill-white/15 text-white/30'
              strokeWidth={1}
            />
            <Ticket
              className='relative size-24 -rotate-12 fill-white/20 text-white/90'
              strokeWidth={1.2}
            />
            <Sparkle className='absolute -end-2 top-2 size-4 fill-white' />
            <Sparkle className='absolute -start-7 bottom-3 size-3 fill-white/80' />
          </div>
        </>
      }
    >
      {record && (
        <div
          role='status'
          className='bg-primary/5 text-accent-foreground flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl px-4 py-3 text-sm wrap-anywhere'
        >
          <Sparkle
            aria-hidden='true'
            className='text-primary size-4 fill-current'
          />
          {record.draw_count > 1 ? (
            <BatchDetails record={record} />
          ) : (
            t(record.prize_name) !== reward && (
              <span className='font-semibold'>{t(record.prize_name)}</span>
            )
          )}
          <span>
            {record.quota_awarded > 0
              ? t('Credited to your wallet: {{amount}}', { amount: reward })
              : t('Better luck next time')}
          </span>
        </div>
      )}
      <div className='space-y-3'>
        <RechargeProgress
          label={spend ? t('Progress this round') : t('Recharge this round')}
          value={progress}
          current={payment.format(current)}
          threshold={payment.format(threshold)}
        />
        {spend && (
          <p className='text-sm'>
            {t('Eligible principal left: {{amount}}', {
              amount: payment.format(principal),
            })}
          </p>
        )}
        {rules.enabled && account.state === 'active' && (
          <p className='text-muted-foreground text-sm'>{nextChance}</p>
        )}
      </div>
    </RewardSummary>
  )
}
