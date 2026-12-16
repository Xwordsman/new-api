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
import { Activity, BarChart3, WalletCards } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { StatCardValue } from '@/components/stat-card-value'
import { StatusBadge } from '@/components/status-badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Card, CardContent } from '@/components/ui/card'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import { getCurrencyDisplay } from '@/lib/currency'
import { formatCompactNumber, formatQuota } from '@/lib/format'
import { getRoleLabel } from '@/lib/roles'

import { getDisplayName } from '../lib'
import type { UserProfile } from '../types'

// ============================================================================
// Profile Header Component
// ============================================================================

interface ProfileHeaderProps {
  profile: UserProfile | null
  loading: boolean
}

export function ProfileHeader({ profile, loading }: ProfileHeaderProps) {
  const { t } = useTranslation()
  const { meta } = getCurrencyDisplay()
  const currencySymbol = meta.kind === 'tokens' ? undefined : meta.symbol

  if (loading) {
    return (
      <Card
        data-card-hover='false'
        className='gap-4 p-4 sm:p-5 xl:flex-row xl:items-center'
      >
        <div className='flex flex-1 items-center gap-4'>
          <Skeleton className='size-14 rounded-2xl' />
          <div className='flex-1 space-y-2'>
            <Skeleton className='h-6 w-2/3' />
            <Skeleton className='h-4 w-1/2' />
          </div>
        </div>
        <div className='grid grid-cols-3 gap-4 xl:w-3/5'>
          {['balance', 'usage', 'requests'].map((key) => (
            <Skeleton key={key} className='h-16' />
          ))}
        </div>
      </Card>
    )
  }

  if (!profile) return null

  const displayName = getDisplayName(profile)
  const avatarName = profile.username || displayName
  const avatarFallback = getUserAvatarFallback(avatarName)
  const avatarFallbackStyle = getUserAvatarStyle(avatarName)
  const roleLabel = getRoleLabel(profile.role)
  const stats: {
    label: string
    value: string
    currencySymbol?: string
    icon: typeof WalletCards
    tone: IconBadgeTone
  }[] = [
    {
      label: t('Current Balance'),
      value: formatQuota(profile.quota),
      currencySymbol,
      icon: WalletCards,
      tone: 'success',
    },
    {
      label: t('Total Usage'),
      value: formatQuota(profile.used_quota),
      currencySymbol,
      icon: BarChart3,
      tone: 'info',
    },
    {
      label: t('API Requests'),
      value: formatCompactNumber(profile.request_count),
      icon: Activity,
      tone: 'primary',
    },
  ]

  return (
    <Card
      data-card-hover='false'
      className='from-primary/5 via-card to-card gap-0 overflow-hidden bg-linear-to-r py-0 xl:grid xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] xl:items-center'
    >
      <CardContent className='min-w-0 p-4 sm:p-5'>
        <div className='flex items-center gap-3 text-left sm:gap-4'>
          <Avatar className='ring-background h-12 w-12 rounded-xl text-sm ring-2 sm:h-16 sm:w-16 sm:rounded-2xl sm:text-lg sm:ring-4'>
            <AvatarFallback
              className='rounded-xl font-semibold text-white sm:rounded-2xl'
              style={avatarFallbackStyle}
            >
              {avatarFallback}
            </AvatarFallback>
          </Avatar>

          <div className='min-w-0 flex-1 space-y-1.5 sm:space-y-2'>
            <div className='flex min-w-0 flex-wrap items-center gap-2'>
              <h2 className='truncate text-xl font-semibold tracking-tight sm:text-2xl'>
                {displayName}
              </h2>
              <StatusBadge
                label={roleLabel}
                variant='neutral'
                copyable={false}
              />
              <StatusBadge
                label={`${t('User ID')} ${profile.id}`}
                variant='info'
                copyText={String(profile.id)}
              />
            </div>

            <div className='text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:gap-x-4 sm:text-sm'>
              {displayName !== profile.username && (
                <span className='truncate'>@{profile.username}</span>
              )}
              {profile.email && (
                <span className='truncate'>{profile.email}</span>
              )}
              {profile.group && (
                <span className='truncate'>{profile.group}</span>
              )}
            </div>
          </div>
        </div>
      </CardContent>
      <div className='min-w-0 border-t xl:border-t-0 xl:border-l'>
        <div className='divide-border/60 grid grid-cols-3 divide-x'>
          {stats.map((item) => (
            <div
              key={item.label}
              data-console-tone={item.tone}
              className='min-w-0 px-2 py-3 sm:px-5 sm:py-4 xl:py-1'
            >
              <div className='flex items-center gap-1 sm:gap-2'>
                <IconBadge tone={item.tone} size='stat'>
                  <item.icon />
                </IconBadge>
                <div className='text-muted-foreground truncate text-xs font-medium tracking-wider uppercase'>
                  {item.label}
                </div>
              </div>

              <StatCardValue
                value={item.value}
                currencySymbol={item.currencySymbol}
                className='mt-2 text-lg font-medium sm:text-3xl'
              />
            </div>
          ))}
        </div>
      </div>
    </Card>
  )
}
