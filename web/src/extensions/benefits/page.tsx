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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  AlarmClock,
  Calculator,
  CalendarCheck,
  Check,
  Gift,
  KeyRound,
  Ticket,
  Tickets,
  WalletCards,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { PublicLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useIsAdmin } from '@/hooks/use-admin'
import { toIntlLocale } from '@/i18n/languages'
import { formatUSDAmount } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { getServerErrorMessage } from '@/lib/server-error-message'
import { beijingDate } from '@/lib/time'
import { useAuthStore } from '@/stores/auth-store'

import { claim, getOffer, getWallet, usd, type Offer, type Wallet } from './api'
import { BenefitsHero } from './benefits-hero'
import { couponGroupLabel } from './group'
import { Referrals } from './referrals'
import { Community } from './shared'
import { useRuleLabels } from './use-rule-labels'

import './page.css'

export function BenefitsPage() {
  const { t } = useTranslation()
  const user = useAuthStore((s) => s.auth.user)
  const isAdmin = useIsAdmin()
  const offer = useQuery({
    queryKey: ['benefits', 'offer', user?.id, isAdmin],
    queryFn: getOffer,
    refetchInterval: 60000,
  })
  const visibleOffer =
    offer.data && 'campaign' in offer.data && (offer.data.enabled || isAdmin)
      ? offer.data
      : undefined
  const needsWallet = !!user && !!visibleOffer?.enabled
  const account = useQuery({
    queryKey: ['benefits', 'wallet', user?.id],
    queryFn: getWallet,
    enabled: needsWallet,
    refetchInterval: 30000,
  })
  return (
    <PublicLayout showMainContainer={false}>
      <main className='benefit-main min-h-screen pt-[var(--app-header-height)]'>
        {offer.isPending && <LoadingState />}
        {offer.isError && <ErrorState onRetry={() => void offer.refetch()} />}
        {offer.isSuccess && !visibleOffer && (
          <EmptyState
            className='mt-20'
            title={t('No event available')}
            icon={Ticket}
          />
        )}
        {offer.isSuccess && visibleOffer && (
          <>
            {needsWallet && account.isPending && <LoadingState />}
            {needsWallet && account.isError && (
              <ErrorState onRetry={() => void account.refetch()} />
            )}
            {(!needsWallet || account.isSuccess) && (
              <Benefits
                offer={visibleOffer}
                wallet={needsWallet ? account.data : undefined}
                receivedAt={account.dataUpdatedAt}
              />
            )}
          </>
        )}
      </main>
    </PublicLayout>
  )
}

function duration(seconds: number) {
  const s = Math.max(0, seconds)
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}

function Benefits({
  offer,
  wallet,
  receivedAt,
}: {
  offer: Offer
  wallet?: Wallet
  receivedAt: number
}) {
  const { t, i18n } = useTranslation()
  const labels = useRuleLabels()
  const client = useQueryClient()
  const currency = {
    minimumFractionDigits: 2,
    digitsSmall: 6,
    digitsLarge: 6,
    abbreviate: false,
    locale: toIntlLocale(i18n.language),
  }
  const date = beijingDate(offer.now)
  const { campaign: c, unit } = offer
  const { daily, invite, payment, spend } = c.rules
  const [time, setTime] = useState(receivedAt)
  useEffect(() => {
    if (!wallet) return
    const timer = window.setInterval(() => setTime(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [wallet])
  const elapsed = Math.max(0, Math.floor((time - receivedAt) / 1000))
  const clock = (wallet?.clock ?? 0) + (c.paused ? 0 : elapsed)
  const tickets = (wallet?.tickets ?? []).filter((ticket) =>
    ticket.state === 'active' ? ticket.ends > clock : ticket.deadline > clock
  )
  const reserved = tickets.filter((ticket) => ticket.state === 'reserved')
  const coupons = tickets.filter((ticket) => ticket.state !== 'reserved')
  const active = coupons.find(
    (ticket) => ticket.state === 'active' && ticket.starts <= clock
  )
  const balance =
    wallet?.trialState === 'active' && wallet.expires > wallet.now + elapsed
      ? wallet.remaining / unit
      : 0
  const mutation = useMutation({
    mutationFn: claim,
    onError: (error) => toast.error(getServerErrorMessage(error)),
    onSuccess: () => toast.success(t('Success')),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ['benefits'] }),
        client.invalidateQueries({ queryKey: ['user-groups'] }),
        client.invalidateQueries({ queryKey: ['user-models'] }),
      ]),
  })
  const preview = !offer.enabled
  const busy = preview || mutation.isPending || c.paused
  const signIn = (
    <Button
      className='btn primary'
      render={<a href='/sign-in?redirect=%2Fbenefits' />}
    >
      {t('Sign in')}
    </Button>
  )
  const showInvite = invite.enabled || payment.enabled || spend.enabled
  const hasInviteSection = showInvite || reserved.length > 0
  let trialLabel =
    preview || wallet?.canClaim ? t('Claim trial credit') : t('Not eligible')
  if (offer.trialFull) trialLabel = t('Daily allocation exhausted')
  if (wallet?.claimed) trialLabel = t('Claimed')
  const trialStatus =
    wallet?.trialState === 'expired' ? t('Expired') : t('Unavailable')
  const hasTrial =
    wallet?.claimed && wallet.trialState === 'active' && balance > 0
  const dailyOpen = daily.enabled && c.issuing && !c.paused
  let dailyLabel = dailyOpen ? t('Check in') : t('Disabled')
  if (wallet?.daily) dailyLabel = t('Checked in')
  let couponLink = dailyOpen
    ? { href: '#daily', label: labels.daily }
    : undefined
  if (!dailyOpen && showInvite && c.issuing && !c.paused) {
    couponLink = { href: '#invite', label: t('Invite friends') }
  }
  if (reserved.length) {
    couponLink = { href: '#invite', label: t('Claim coupon') }
  }
  const readyCount = coupons.filter((ticket) => ticket.state === 'ready').length
  const timeLeft = active ? duration(active.ends - clock) : undefined
  const rules = [
    {
      icon: WalletCards,
      title: t('How to use trial credit'),
      body: c.allowTrial
        ? t('Use in regular groups and the active coupon group.')
        : t('Regular groups only.'),
    },
    {
      icon: AlarmClock,
      title: t('Activation'),
      body: t(
        'Claim and activate within {{days}} days of issue. Time or credit runs out first.',
        { days: c.claimDays }
      ),
    },
    {
      icon: KeyRound,
      title: t('How to use the group'),
      body: t(
        'Activate a coupon and choose its group for an API key. Expired keys stop working.'
      ),
    },
    {
      icon: Calculator,
      title: t('How discounts work'),
      body: t('Model list price × coupon multiplier. Discounts do not stack.'),
    },
  ]
  return (
    <div className='benefit-page' data-preview={preview}>
      <BenefitsHero
        offer={offer}
        wallet={wallet}
        balance={formatUSDAmount(balance, currency)}
        timeLeft={timeLeft}
        couponCount={coupons.length}
        pending={reserved.length > 0}
        hasInviteSection={hasInviteSection}
      />
      {!preview && (c.paused || !c.issuing) && (
        <p role='status' className='rounded-xl bg-amber-500/15 p-4'>
          {c.paused
            ? t('Paused')
            : t('Issuance stopped. Existing coupons remain valid.')}
        </p>
      )}
      <section id='welcome' className='panel reward'>
        <div className='red-envelope' aria-hidden='true'>
          <div className='note' />
          <div className='fold' />
          <div className='seal'>{t('Good fortune')}</div>
        </div>
        <div className='offer-copy'>
          <h2>
            {t('Newcomer trial credit')}
            <Badge className='tag'>{t('One per account')}</Badge>
          </h2>
          <div className='offer-line'>
            <strong>
              {formatUSDAmount(wallet?.claimed ? balance : c.amount, currency)}
            </strong>
            {c.trial && !wallet?.claimed && (
              <span>{t('Try it without topping up')}</span>
            )}
            {wallet?.claimed && (
              <span>{hasTrial ? t('Claimed') : trialStatus}</span>
            )}
          </div>
          <p>
            {c.invitedOnly
              ? t(
                  'New users who register via an invite can claim after email verification and review.'
                )
              : t(
                  'New users who register during the event can claim after email verification and review.'
                )}
          </p>
        </div>
        <div className='claim-box'>
          {preview || wallet ? (
            <Button
              className='btn primary'
              disabled={
                busy || !c.trial || !wallet?.canClaim || offer.trialFull
              }
              onClick={() => mutation.mutate({ action: 'trial' })}
            >
              <Gift />
              {c.trial || wallet?.claimed ? trialLabel : t('Disabled')}
            </Button>
          ) : (
            signIn
          )}
          {!wallet?.claimed && c.trial && (
            <small>
              {t('Valid for {{days}} days after claiming', {
                days: formatNumber(c.days),
              })}
            </small>
          )}
          {wallet && hasTrial && (
            <small>{duration(wallet.expires - wallet.now - elapsed)}</small>
          )}
        </div>
      </section>
      <section id='daily' className='panel reward'>
        <div className='calendar' aria-hidden='true'>
          <div>
            {date &&
              t('Month {{month}}', {
                month: formatNumber(date.getMonth() + 1),
              })}
          </div>
          <b>{date && String(date.getDate()).padStart(2, '0')}</b>
          <Check />
        </div>
        <div className='offer-copy'>
          <h2>
            {labels.daily}
            <Badge className='tag'>
              {wallet?.daily ? t('Checked in') : t('Once a day')}
            </Badge>
          </h2>
          <div className='offer-line'>
            {dailyOpen ? (
              <>
                <strong>
                  {formatNumber(daily.hours)} {t('hours')}
                </strong>
                <span>
                  {t('{{ratio}}× coupon', { ratio: String(daily.ratio) })}
                </span>
              </>
            ) : (
              <strong>{t('Paused')}</strong>
            )}
          </div>
          {dailyOpen && (
            <p>
              {wallet?.daily
                ? t('Resets at midnight Beijing time.')
                : t(
                    'All users can claim one coupon a day. Time starts upon activation.'
                  )}
            </p>
          )}
        </div>
        <div className='claim-box'>
          {preview || wallet ? (
            <Button
              className='btn primary'
              disabled={busy || !dailyOpen || wallet?.daily}
              onClick={() => mutation.mutate({ action: 'daily' })}
            >
              <CalendarCheck />
              {dailyLabel}
            </Button>
          ) : (
            signIn
          )}
          {wallet?.daily ? (
            <a className='text-link' href='#coupons'>
              {t('My coupons')}
            </a>
          ) : (
            dailyOpen && <small>{t('Resets at midnight Beijing time.')}</small>
          )}
        </div>
      </section>
      {hasInviteSection && (
        <Referrals offer={offer} wallet={wallet} signIn={signIn}>
          {reserved.map((ticket) => (
            <div key={ticket.id} className='between collect'>
              <span>
                {labels[ticket.kind]} · {ticket.ratio}× ·{' '}
                {formatNumber(ticket.hours)} {t('hours')} ·{' '}
                {usd(ticket.limit / unit)} · {duration(ticket.deadline - clock)}
              </span>
              <Button
                className='btn primary'
                disabled={busy}
                onClick={() =>
                  mutation.mutate({ action: 'claim', id: ticket.id })
                }
              >
                {t('Claim coupon')}
              </Button>
            </div>
          ))}
        </Referrals>
      )}
      <section id='coupons' className='panel'>
        <div className='between section-title'>
          <h2>
            <span className='square'>
              <Ticket />
            </span>
            {t('My coupons')}
            <span className='wallet-count'>
              {t('Awaiting activation')} · {formatNumber(readyCount)}
            </span>
          </h2>
          <Badge className='tag'>
            {t('Coupon group')} · {active ? t('Active') : t('Not activated')}
          </Badge>
        </div>
        <div className='access' data-live={!!active}>
          <div>
            <h3>
              {active
                ? `${couponGroupLabel(active.route)} · ${active.ratio}×`
                : t('Activate a coupon to unlock the group')}
            </h3>
            <p>
              {t(
                'Activate a coupon and choose its group for an API key. Expired keys stop working.'
              )}
            </p>
          </div>
          {active && <strong>{timeLeft}</strong>}
        </div>
        {!coupons.length && (
          <EmptyState
            className='empty-bag'
            icon={Tickets}
            title={t('No coupons yet')}
            description={t('Check-in and referral coupons appear here.')}
            action={
              !preview && !wallet
                ? signIn
                : couponLink && (
                    <a className='text-link' href={couponLink.href}>
                      {couponLink.label}
                    </a>
                  )
            }
          />
        )}
        {coupons.map((ticket) => {
          const ready = ticket.state === 'ready'
          const running = active?.id === ticket.id
          const activation = running ? ticket.ends : ticket.starts
          const status = running ? t('Group time left') : t('Queued')
          const end = ready ? ticket.deadline : activation
          return (
            <article key={ticket.id} className='voucher' data-running={running}>
              <div className='face'>
                <b>
                  {formatNumber(ticket.hours)} {t('hours')}
                </b>
                <span>
                  {t('{{ratio}}× coupon', { ratio: String(ticket.ratio) })}
                </span>
              </div>
              <div className='meta min-w-0'>
                <h3>{labels[ticket.kind]}</h3>
                <p className='max-h-24 overflow-y-auto'>
                  {couponGroupLabel(ticket.route)} ·{' '}
                  {ticket.models.join(', ') || t('No models available')}
                </p>
                <p>
                  {t('List price cap')} {usd(ticket.used / unit)} /{' '}
                  {usd(ticket.limit / unit)} ·{' '}
                  {ready ? t('Activate within') : status}{' '}
                  {duration(end - clock)}
                </p>
              </div>
              {ready && (
                <Button
                  className='btn primary'
                  disabled={
                    busy ||
                    !ticket.models.length ||
                    (!!active &&
                      (active.route !== ticket.route ||
                        active.ratio !== ticket.ratio))
                  }
                  onClick={() =>
                    mutation.mutate({ action: 'activate', id: ticket.id })
                  }
                >
                  {active ? t('Queue coupon') : t('Activate coupon')}
                </Button>
              )}
              {running && !c.paused && ticket.models.length > 0 && (
                <Button className='btn primary' render={<Link to='/keys' />}>
                  <Check />
                  {t('API Keys')}
                </Button>
              )}
            </article>
          )
        })}
        <div className='wallet-foot'>
          <small>
            {t('Queue coupons with the same group and multiplier.')}{' '}
            {t(
              'Coupon requests support Chat Completions, Responses and Messages only.'
            )}
          </small>
          <small>
            {labels.daily} · {t('List price cap')} {usd(daily.cap)} ·{' '}
            {t('Daily limit')} {usd(c.dailyCap)} · {t('Concurrency')}{' '}
            {formatNumber(c.concurrency)} · {formatNumber(c.rpm)} RPM
          </small>
        </div>
      </section>
      <section className='rules'>
        {rules.map(({ icon: Icon, title, body }) => (
          <article key={title}>
            <Icon />
            <h3>{title}</h3>
            <p>{body}</p>
          </article>
        ))}
      </section>
      <Community settings={c} />
    </div>
  )
}
