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
import { Wallet, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { StatCardValue } from '@/components/stat-card-value'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Progress, ProgressLabel } from '@/components/ui/progress'
import { useUserDisplay } from '@/hooks/use-user-display'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import '@/styles/reward-summary.css'

export function RewardSummary({
  banner,
  children,
  stats,
  walletLabel,
}: {
  banner: ReactNode
  children: ReactNode
  stats: { title: string; value: string; icon: LucideIcon; color: string }[]
  walletLabel?: string
}) {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const { displayName } = useUserDisplay(user)
  const avatarName = user?.username || displayName
  return (
    <Card
      role='region'
      aria-label={displayName}
      data-card-hover='false'
      className='@container/summary min-w-0 justify-between gap-5 p-4 sm:gap-6 sm:p-6'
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
            {t('User ID')} · {user?.id}
          </p>
        </div>
        <Button render={<Link to='/wallet' role='link' />}>
          <Wallet aria-hidden='true' />
          {walletLabel ?? t('Recharge')}
        </Button>
      </div>
      <div className='reward-banner relative isolate overflow-hidden rounded-xl p-5 text-white'>
        {banner}
      </div>
      {children}
      <div
        className={cn(
          '@container/stats grid gap-2 sm:gap-3',
          stats.length === 4 ? 'grid-cols-2' : 'grid-cols-3',
          stats.length === 4 &&
            stats.every(({ value }) => value.length <= 7) &&
            '@lg/summary:grid-cols-4'
        )}
      >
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
              className={cn(
                'text-xl font-semibold sm:text-2xl',
                value.length > 10 && 'text-base sm:text-xl'
              )}
            />
          </div>
        ))}
      </div>
    </Card>
  )
}

export function RechargeProgress({
  label,
  value,
  current,
  threshold,
}: {
  label: string
  value: number
  current: string
  threshold: string
}) {
  return (
    <Progress
      value={Math.min(100, Math.max(0, value))}
      getAriaValueText={() => `${current} / ${threshold}`}
      className='[&_[data-slot=progress-indicator]]:from-primary [&_[data-slot=progress-indicator]]:to-chart-3 items-baseline gap-x-2 [&_[data-slot=progress-indicator]]:rounded-full [&_[data-slot=progress-indicator]]:bg-linear-to-r [&_[data-slot=progress-track]]:h-2.5'
    >
      <ProgressLabel>{label}</ProgressLabel>
      <div className='ms-auto text-right font-semibold tabular-nums'>
        <span className='text-accent-foreground text-lg'>{current}</span>
        <span className='text-muted-foreground font-normal'>
          {' '}
          / {threshold}
        </span>
      </div>
    </Progress>
  )
}
