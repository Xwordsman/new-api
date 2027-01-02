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
  CircleCheck,
  Copy,
  Gift,
  Link2,
  LockKeyhole,
  UsersRound,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress, ProgressLabel } from '@/components/ui/progress'
import { generateAffiliateLink } from '@/features/wallet/lib/affiliate'
import { formatCNYAmount } from '@/lib/currency'
import { formatNumber } from '@/lib/format'

import { usd, type Offer, type Wallet } from './api'
import { inviteHours } from './coupons'
import { useRuleLabels } from './use-rule-labels'

type ReferralProps = {
  offer: Offer
  wallet?: Wallet
  signIn: ReactNode
  children: ReactNode
}

export function Referrals({ offer, wallet, signIn, children }: ReferralProps) {
  const { t } = useTranslation()
  const labels = useRuleLabels()
  const { campaign: c } = offer
  const { invite, payment, spend } = c.rules
  const link = wallet?.aff
    ? generateAffiliateLink(encodeURIComponent(wallet.aff))
    : ''
  const today = wallet?.todayInvites ?? []
  const totalHours = today.reduce((sum, ticket) => sum + ticket.hours, 0)
  const limit = c.maxInvites
  const full = offer.inviteFull || today.length >= limit
  const start = Math.min(
    Math.floor(today.length / 5) * 5,
    Math.max(0, limit - 5)
  )
  const steps = Array.from({ length: Math.min(limit, 5) }, (_, i) => start + i)
  const qualification = {
    usage: t(
      'First successful paid request in a regular group, including trial credit.'
    ),
    payment: t('First top-up after the cooling-off period.'),
    either: t(
      'First billed request in a regular group or a cleared first top-up.'
    ),
  }[c.qualification]
  return (
    <section id='invite' className='panel'>
      <div className='between section-title'>
        <h2>
          <span className='square'>
            <UsersRound />
          </span>
          {t('Invite friends for coupons')}
        </h2>
        <Badge className='tag'>
          {t('Up to {{limit}} friends a day', { limit: formatNumber(limit) })}
        </Badge>
      </div>
      {invite.enabled && c.issuing && !c.paused && !full && (
        <h3 className='invite-lead'>
          {t('Your next qualified referral earns you')}{' '}
          <b>
            {t('{{ratio}}× time pass', { ratio: String(invite.ratio) })} ·{' '}
            {formatNumber(inviteHours(c, today.length + 1))} {t('hours')}
          </b>
        </h3>
      )}
      <p>
        {t(
          'New friends must register with your link, verify email and pass review.'
        )}{' '}
        {qualification}{' '}
        {invite.enabled && t('Referral tiers reset at midnight Beijing time.')}
      </p>
      {(payment.enabled || spend.enabled) &&
        (['payment', 'spend'] as const).map((kind) => {
          const rule = c.rules[kind]
          if (!rule.enabled) return null
          return (
            <p key={kind}>
              <strong>
                {labels[kind]}{' '}
                {kind === 'payment'
                  ? formatCNYAmount(c.firstPayment)
                  : usd(c.spend)}
              </strong>{' '}
              · {formatNumber(rule.hours)} {t('hours')} · {rule.ratio}× ·{' '}
              {t('List price cap')} {usd(rule.cap)}
            </p>
          )
        })}
      <div className='share row'>
        <span className='row'>
          <Link2 className='size-4' />
          {t('Referral link')}
        </span>
        {link ? (
          <>
            <code className='truncate' title={link}>
              {link}
            </code>
            <CopyButton
              size='default'
              className='btn primary'
              value={link}
              aria-label={t('Copy link')}
            >
              {t('Copy link')}
            </CopyButton>
          </>
        ) : (
          <>
            <code className='truncate'>
              {wallet ? t('Unavailable') : generateAffiliateLink('…')}
            </code>
            {offer.enabled && !wallet ? (
              signIn
            ) : (
              <Button className='btn primary' disabled>
                <Copy />
                {t('Copy link')}
              </Button>
            )}
          </>
        )}
      </div>
      {invite.enabled && (
        <>
          <Progress
            value={Math.min(today.length, limit)}
            max={limit}
            className='progress-head'
          >
            <ProgressLabel>
              {t('Today’s referral progress')}{' '}
              <b>
                {formatNumber(today.length)} / {formatNumber(limit)}
              </b>
            </ProgressLabel>
            <span>
              {t('{{hours}}h unlocked today', {
                hours: formatNumber(totalHours),
              })}
            </span>
          </Progress>
          <div className='stamps'>
            {steps.map((index) => {
              const issued = today[index]
              const pending = issued?.state === 'reserved'
              const expired =
                issued?.state === 'expired' || issued?.state === 'revoked'
              const claimed = !!issued && !pending && !expired
              let Icon = LockKeyhole
              let status = t('To unlock')
              if (pending) {
                Icon = Gift
                status = t('Ready to claim')
              }
              if (claimed) {
                Icon = CircleCheck
                status = t('Claimed')
              }
              if (expired) status = t('Expired')
              return (
                <div
                  key={index}
                  className='stamp'
                  data-state={claimed ? 'done' : issued?.state}
                >
                  <span>
                    {t('Friend #{{number}}', {
                      number: formatNumber(index + 1),
                    })}
                    <Icon />
                  </span>
                  <b>
                    {formatNumber(issued?.hours ?? inviteHours(c, index + 1))}{' '}
                    {t('hours')}
                  </b>
                  <span className='state'>
                    {issued?.ratio ?? invite.ratio}× <span>{status}</span>
                  </span>
                </div>
              )
            })}
          </div>
          <div className='between collect'>
            <p>
              {t('List price cap')} {usd(invite.cap)} · {labels.invite}{' '}
              {formatNumber(wallet?.qualified ?? 0)} /{' '}
              {formatNumber(wallet?.invited ?? 0)}
            </p>
            {(!wallet ||
              !wallet.tickets?.some(
                (ticket) => ticket.state === 'reserved'
              )) && (
              <Button className='btn primary' disabled>
                {t('Claim coupon')}
              </Button>
            )}
          </div>
        </>
      )}
      {invite.enabled && full && (
        <Badge className='tag'>{t('Daily allocation exhausted')}</Badge>
      )}
      {children}
    </section>
  )
}
