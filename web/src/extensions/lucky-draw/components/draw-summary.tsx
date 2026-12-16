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
import { Link } from '@tanstack/react-router'
import {
  Coins,
  Sparkle,
  Ticket,
  TicketCheck,
  Tickets,
  Wallet,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { StatCardValue } from '@/components/stat-card-value'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Progress, ProgressLabel } from '@/components/ui/progress'
import { useUserDisplay } from '@/hooks/use-user-display'
import { toIntlLocale } from '@/i18n/languages'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { useAuthStore } from '@/stores/auth-store'

import type { DrawDashboard } from '../types'

export function DrawSummary({ data }: { data: DrawDashboard }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const user = useAuthStore((state) => state.auth.user)
  const { displayName } = useUserDisplay(user)
  const avatarName = user?.username || displayName
  const { account, rules, remaining_attempts } = data
  const available = formatNumber(remaining_attempts, locale)
  // The recharge rule has its own currency, independent of the wallet display.
  const payment = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: rules.currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 0,
    maximumFractionDigits: 6,
  })
  const threshold = Number(rules.threshold_amount)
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
    <Card
      role='region'
      aria-label={displayName}
      data-card-hover='false'
      className='min-w-0 justify-between gap-5 p-4 sm:gap-6 sm:p-6'
    >
      <div className='flex items-center gap-3'>
        <Avatar className='size-11'>
          <AvatarFallback
            className='font-semibold text-white'
            style={getUserAvatarStyle(avatarName)}
          >
            {getUserAvatarFallback(avatarName)}
          </AvatarFallback>
        </Avatar>
        <div className='min-w-0 flex-1'>
          <p className='truncate text-base font-semibold' title={displayName}>
            {displayName}
          </p>
          <p className='text-muted-foreground text-xs'>
            {t('User ID')} · {account.user_id}
          </p>
        </div>
        <Button render={<Link to='/wallet' role='link' />}>
          <Wallet aria-hidden='true' />
          {t('Recharge')}
        </Button>
      </div>
      <div className='draw-ticket relative isolate overflow-hidden rounded-xl p-5 text-white'>
        <p className='font-medium'>{t('Draws available')}</p>
        <StatCardValue
          className='mt-2 max-w-[70%] text-5xl font-semibold text-white sm:text-5xl'
          value={available}
        />
        <div
          aria-hidden='true'
          className='absolute end-[6%] top-1/2 -z-10 -translate-y-1/2'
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
      </div>
      <div className='space-y-3'>
        <Progress
          value={progress}
          getAriaValueText={() =>
            `${payment.format(current)} / ${payment.format(threshold)}`
          }
          className='[&_[data-slot=progress-indicator]]:from-primary [&_[data-slot=progress-indicator]]:to-chart-3 items-baseline gap-x-2 [&_[data-slot=progress-indicator]]:rounded-full [&_[data-slot=progress-indicator]]:bg-linear-to-r [&_[data-slot=progress-track]]:h-2.5'
        >
          <ProgressLabel>{t('Recharge this round')}</ProgressLabel>
          <div className='ms-auto text-right font-semibold tabular-nums'>
            <span className='text-accent-foreground text-lg'>
              {payment.format(current)}
            </span>
            <span className='text-muted-foreground font-normal'>
              {' '}
              / {payment.format(threshold)}
            </span>
          </div>
        </Progress>
        {rules.enabled && account.state === 'active' && (
          <p className='text-muted-foreground text-sm'>
            {t('Recharge {{amount}} more to earn 1 draw chance.', {
              amount: payment.format(Number(data.remaining_amount)),
            })}
          </p>
        )}
      </div>
      <div className='@container/stats grid grid-cols-3 gap-2 sm:gap-3'>
        {stats.map(({ title, icon: Icon, value, color }) => (
          <div
            key={title}
            role='group'
            aria-label={title}
            className='bg-muted/50 flex min-w-0 flex-col justify-between gap-3 rounded-xl p-2.5 max-[360px]:px-1 sm:p-3.5'
          >
            <div className='text-muted-foreground flex flex-col items-start gap-1.5 text-xs wrap-anywhere @sm/stats:flex-row @sm/stats:items-center'>
              <Icon aria-hidden='true' className={`size-4 ${color}`} />
              {title}
            </div>
            <StatCardValue
              value={value}
              className='text-xl font-semibold sm:text-2xl'
            />
          </div>
        ))}
      </div>
    </Card>
  )
}
