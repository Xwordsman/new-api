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
import { totalInviteHours } from './coupons'

type HeroProps = {
  offer: Offer
  wallet?: BenefitWallet
  balance: string
  timeLeft?: string
  activeRatio?: number
  readyCount: number
  onOpenCoupons: () => void
  pending: boolean
  hasInviteSection: boolean
}

export function BenefitsHero({
  offer,
  wallet,
  balance,
  timeLeft,
  activeRatio,
  readyCount,
  onOpenCoupons,
  pending,
  hasInviteSection,
}: HeroProps) {
  const { t } = useTranslation()
  const { available, year } = useNewYearTheme()
  const newYear = available && year === '2027'
  const systemName = useSystemConfigStore((s) => s.config.systemName)
  const { trial, issuing, paused, rules } = offer.campaign
  const { daily, invite } = rules
  const inviteLimit = totalInviteHours(
    offer.campaign,
    offer.campaign.maxInvites
  )
  const inviteFull =
    offer.inviteFull ||
    (wallet?.todayInvites?.length ?? 0) >= offer.campaign.maxInvites
  const sameRate =
    !daily.enabled || !invite.enabled || daily.ratio === invite.ratio
  const featured = daily.enabled ? daily : invite
  const open = issuing && !paused
  const offerRatio =
    open && sameRate && featured.enabled ? featured.ratio : undefined
  const groupRatio = activeRatio ?? offerRatio
  const canCheckIn = open && daily.enabled && !wallet?.daily
  const welcome =
    open &&
    trial &&
    !offer.trialFull &&
    (!wallet || (wallet.newcomer && wallet.canClaim))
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
        (readyCount ? t('Awaiting activation') : t('Not activated')),
      href: '#coupons',
    },
  ]
  const shortcuts = []
  if (welcome) {
    shortcuts.push({ href: '#welcome', label: t('Claim welcome gift') })
  }
  if (canCheckIn) shortcuts.push({ href: '#daily', label: t('Check in') })
  if (pending || (hasInviteSection && open)) {
    shortcuts.push({
      href: '#invite',
      label: pending ? t('Claim coupon') : t('Invite friends'),
    })
  }
  const status = timeLeft ? t('Activated') : t('Not activated')

  let description = t(
    'Activate a coupon and choose its group for an API key. Expired keys stop working.'
  )
  if (open && invite.enabled && inviteFull) {
    description = t(
      'Today’s referral limit has been reached. Try again after midnight Beijing time.'
    )
  } else if (open && daily.enabled && invite.enabled) {
    description = t(
      'Check in for {{daily}}h and earn up to {{invite}}h more each day with referrals',
      {
        daily: formatNumber(daily.hours),
        invite: formatNumber(inviteLimit),
      }
    )
  } else if (open && daily.enabled) {
    description = t('Check in daily for {{hours}}h', {
      hours: formatNumber(daily.hours),
    })
  } else if (open && invite.enabled) {
    description = t(
      'Invite friends to earn up to {{hours}}h a day at {{ratio}}×',
      {
        hours: formatNumber(inviteLimit),
        ratio: String(invite.ratio),
      }
    )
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
        <div className='hero-copy'>
          <div className='eyebrow'>
            <b>{newYear ? t('New Year special') : t('My coupons')}</b>
            <span />
            {systemName}
          </div>
          <h1>
            {offerRatio !== undefined && <b>{offerRatio}×</b>}{' '}
            {t('Invite and earn time')}
          </h1>
          <p className='hero-text'>{description}</p>
          {shortcuts.length > 0 && (
            <div className='hero-links row'>
              {shortcuts.map(({ href, label }, index) => (
                <a
                  key={href}
                  className={buttonVariants({
                    className: index === 0 ? 'btn gold' : 'btn ghost',
                  })}
                  href={href}
                >
                  {label}
                  {index === 0 && <ArrowDown />}
                </a>
              ))}
            </div>
          )}
        </div>
        <aside
          className='coupon-pass'
          aria-label={t('My coupons')}
          data-active={!!timeLeft && !paused}
        >
          <div className='between'>
            <h2>
              <Ticket />
              {groupRatio !== undefined && <b>{groupRatio}×</b>}
              {t('Coupon group')}
            </h2>
            <Badge className='tag'>{paused ? t('Paused') : status}</Badge>
          </div>
          <div className='between pass-time'>
            <strong role='timer' aria-label={t('Group time left')}>
              {timeLeft ?? '00:00:00'}
            </strong>
            <span>
              {t('Awaiting activation')} <b>{formatNumber(readyCount)}</b>
            </span>
          </div>
          <div className='row pass-links'>
            <a
              className={buttonVariants({ className: 'btn primary' })}
              href='#coupons'
              onClick={onOpenCoupons}
            >
              {readyCount && !paused
                ? t('Open coupons to activate')
                : t('My coupons')}
              <ChevronRight />
            </a>
            <Link
              className={buttonVariants({
                variant: 'outline',
                className: 'btn',
              })}
              to='/wallet'
            >
              {t('Recharge')}
            </Link>
          </div>
        </aside>
        {!offer.enabled && (
          <Badge className='preview-label'>
            {t('Preview')} · {t('Plugin disabled')}
          </Badge>
        )}
      </div>
      <nav className='summary' aria-label={t('Invite and earn time')}>
        {overview.map(({ icon: Icon, label, value, href }, index) => (
          <a
            href={href}
            key={label}
            onClick={href === '#coupons' ? onOpenCoupons : undefined}
            aria-label={`${label} ${value}`}
          >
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
