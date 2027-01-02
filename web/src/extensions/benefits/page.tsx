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
import {
  Activity,
  AlarmClock,
  Calculator,
  CalendarCheck,
  Check,
  Gift,
  KeyRound,
  Ticket,
  LockKeyhole,
  TicketCheck,
  WalletCards,
} from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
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
import { CouponWallet } from './coupon-wallet'
import { duration, groupCoupons, type CouponTab } from './coupons'
import { Referrals } from './referrals'
import { Community } from './shared'
import { useRuleLabels } from './use-rule-labels'

import './page.css'

const AdminReports = lazy(() => import('./admin-reports'))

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
                adminId={isAdmin ? user?.id : undefined}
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

function Benefits({
  offer,
  adminId,
  wallet,
  receivedAt,
}: {
  offer: Offer
  adminId?: number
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
  const coupons = groupCoupons(wallet?.tickets ?? [], clock)
  const { active, ready, activated, reserved } = coupons
  const defaultTab = ready.length || !activated.length ? 'ready' : 'active'
  const [tab, setTab] = useState<CouponTab>()
  const openCoupons = () => setTab(defaultTab)
  const balance =
    wallet?.trialState === 'active' && wallet.expires > wallet.now + elapsed
      ? wallet.remaining / unit
      : 0
  const mutation = useMutation({
    mutationFn: claim,
    onError: (error) => toast.error(getServerErrorMessage(error)),
    onSuccess: (_, { action }) => {
      if (action === 'activate') setTab('active')
      if (action === 'daily' || action === 'claim') setTab('ready')
      toast.success(t('Success'))
    },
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
  const returning = wallet?.newcomer === false && !wallet.claimed
  let trialLabel =
    preview || wallet?.canClaim ? t('Claim trial credit') : t('Not eligible')
  if (offer.trialFull) trialLabel = t('Daily allocation exhausted')
  if (returning) trialLabel = t('Only for users who joined during the event')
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
  const timeLeft = active ? duration(coupons.ends - clock) : undefined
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
        activeRatio={active?.ratio}
        readyCount={ready.length}
        onOpenCoupons={openCoupons}
        pending={reserved.length > 0}
        hasInviteSection={hasInviteSection}
      />
      {adminId !== undefined && (
        <nav
          className='flex flex-wrap justify-end gap-x-5 gap-y-2'
          aria-label={t('Admins only')}
        >
          <a href='#benefit-claims' className='text-link'>
            <TicketCheck className='size-4' />
            {t('Sitewide coupon claims')}
          </a>
          <a href='#benefit-usage' className='text-link'>
            <Activity className='size-4' />
            {t('Sitewide coupon usage')}
          </a>
        </nav>
      )}
      {!preview && (c.paused || !c.issuing) && (
        <p role='status' className='rounded-xl bg-amber-500/15 p-4'>
          {c.paused
            ? t('Paused')
            : t('Issuance stopped. Existing coupons remain valid.')}
        </p>
      )}
      <section id='welcome' className='panel reward' data-returning={returning}>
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
            {c.trial && !returning && !wallet?.claimed && (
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
                busy ||
                !c.trial ||
                returning ||
                !wallet?.canClaim ||
                offer.trialFull
              }
              onClick={() => mutation.mutate({ action: 'trial' })}
            >
              {returning ? <LockKeyhole /> : <Gift />}
              {c.trial || wallet?.claimed ? trialLabel : t('Disabled')}
            </Button>
          ) : (
            signIn
          )}
          {returning &&
            c.trial &&
            (dailyOpen || (showInvite && c.issuing && !c.paused)) && (
              <small className='other-rewards'>
                {t('You can still earn coupons')}
                {dailyOpen && <a href='#daily'>{labels.daily}</a>}
                {showInvite && <a href='#invite'>{t('Invite friends')}</a>}
              </small>
            )}
          {!returning && !wallet?.claimed && c.trial && (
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
                  {t('{{ratio}}× time pass', { ratio: String(daily.ratio) })}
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
            <a className='text-link' href='#coupons' onClick={openCoupons}>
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
      <CouponWallet
        offer={offer}
        wallet={wallet}
        coupons={coupons}
        clock={clock}
        tab={tab ?? defaultTab}
        onTabChange={setTab}
        busy={busy}
        onActivate={(id) => mutation.mutate({ action: 'activate', id })}
        emptyAction={
          !preview && !wallet
            ? signIn
            : couponLink && (
                <a className='text-link' href={couponLink.href}>
                  {couponLink.label}
                </a>
              )
        }
      />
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
      {adminId !== undefined && (
        <Suspense fallback={<LoadingState />}>
          <AdminReports key={adminId} adminId={adminId} unit={unit} />
        </Suspense>
      )}
    </div>
  )
}
