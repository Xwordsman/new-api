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
  ArrowDown,
  CalendarCheck2,
  ChevronRight,
  Ticket,
  Timer,
  Users,
  Wallet,
} from 'lucide-react'
import type { CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { useNewYearTheme } from '@/extensions/new-year-theme/context'
import { formatNumber } from '@/lib/format'
import { useSystemConfigStore } from '@/stores/system-config-store'

import type { Offer, Wallet as BenefitWallet } from './api'

type HeroProps = {
  offer: Offer
  wallet?: BenefitWallet
  balance: string
  timeLeft?: string
  couponCount: number
  pending: boolean
  hasInviteSection: boolean
}

export function BenefitsHero({
  offer,
  wallet,
  balance,
  timeLeft,
  couponCount,
  pending,
  hasInviteSection,
}: HeroProps) {
  const { t } = useTranslation()
  const { available, year } = useNewYearTheme()
  const newYear = available && year === '2027'
  const systemName = useSystemConfigStore((s) => s.config.systemName)
  const { trial, issuing, paused, rules } = offer.campaign
  const { daily, invite } = rules
  const sameRate =
    !daily.enabled || !invite.enabled || daily.ratio === invite.ratio
  const featured = daily.enabled ? daily : invite
  const open = issuing && !paused
  const canCheckIn = open && daily.enabled && !wallet?.daily
  const welcome =
    open && trial && !offer.trialFull && (!wallet || wallet.canClaim)
  const checkInStatus = canCheckIn ? t('Not checked in') : t('Paused')
  const overview = [
    {
      icon: Wallet,
      label: t('Trial credit'),
      value: balance,
      href: '#welcome',
    },
    {
      icon: CalendarCheck2,
      label: t('Check-in today'),
      value: wallet?.daily ? t('Checked in') : checkInStatus,
      href: '#daily',
    },
    {
      icon: Users,
      label: t('Qualified referrals'),
      value: t('{{total}} people', {
        total: formatNumber(wallet?.qualified ?? 0),
      }),
      href: hasInviteSection ? '#invite' : '#coupons',
    },
    {
      icon: Timer,
      label: timeLeft ? t('Group time left') : t('Coupon group'),
      value:
        timeLeft ??
        (couponCount ? t('Awaiting activation') : t('Not activated')),
      href: '#coupons',
    },
  ]
  let primary = { href: '#coupons', label: t('My coupons') }
  if (hasInviteSection && open) {
    primary = { href: '#invite', label: t('Invite friends') }
  }
  if (canCheckIn && !couponCount) {
    primary = { href: '#daily', label: t('Check in') }
  }
  if (pending) primary = { href: '#invite', label: t('Claim coupon') }
  if (welcome) primary = { href: '#welcome', label: t('Claim welcome gift') }

  let description = t(
    'Activate a coupon and choose its group for an API key. Expired keys stop working.'
  )
  if (open && daily.enabled && invite.enabled) {
    description = t(
      'Check in daily for {{daily}}h and earn {{invite}}h per qualified referral',
      {
        daily: formatNumber(daily.hours),
        invite: formatNumber(invite.hours),
      }
    )
  } else if (open && daily.enabled) {
    description = t('Check in daily for {{hours}}h', {
      hours: formatNumber(daily.hours),
    })
  } else if (open && invite.enabled) {
    description = t('Invite friends to earn {{hours}}h at {{ratio}}×', {
      hours: formatNumber(invite.hours),
      ratio: String(invite.ratio),
    })
  }

  return (
    <section className='splash'>
      <div
        className={newYear ? 'benefit-banner is-holiday' : 'benefit-banner'}
        style={
          {
            '--holiday-image': "url('/images/moto-new-year-2027.webp')",
          } as CSSProperties
        }
      >
        <div className='eyebrow'>
          <b>{newYear ? t('New Year') : t('My coupons')}</b>
          <span />
          {systemName}
        </div>
        <h1>
          {open && sameRate && featured.enabled && <b>{featured.ratio}×</b>}{' '}
          {newYear ? t('New Year special') : t('Benefits center')}
        </h1>
        <p className='hero-text'>{description}</p>
        <div className='hero-links row'>
          {primary.href !== '#coupons' && (
            <a
              className={buttonVariants({ className: 'btn gold' })}
              href={primary.href}
            >
              {primary.label}
              <ArrowDown />
            </a>
          )}
          <a
            className={buttonVariants({ className: 'btn ghost' })}
            href='#coupons'
          >
            <Ticket />
            {t('My coupons')}
            <span>{formatNumber(couponCount)}</span>
          </a>
        </div>
        {!newYear && <Ticket className='banner-ticket' aria-hidden />}
        {!offer.enabled && (
          <Badge className='preview-label'>
            {t('Preview')} · {t('Plugin disabled')}
          </Badge>
        )}
      </div>
      <nav className='summary' aria-label={t('Benefits center')}>
        {overview.map(({ icon: Icon, label, value, href }, index) => (
          <a href={href} key={label} aria-label={`${label} ${value}`}>
            <span className='square'>
              <Icon />
            </span>
            <span>
              {label}
              <b>{value}</b>
            </span>
            {index === overview.length - 1 && (
              <ChevronRight className='size-4 shrink-0' />
            )}
          </a>
        ))}
      </nav>
    </section>
  )
}
