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
  ArrowDown,
  Calculator,
  CalendarCheck,
  Check,
  Gift,
  KeyRound,
  Ticket,
  Timer,
  Users,
  WalletCards,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { PublicLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useNewYearTheme } from '@/extensions/new-year-theme/context'
import { generateAffiliateLink } from '@/features/wallet/lib/affiliate'
import { useIsAdmin } from '@/hooks/use-admin'
import { formatCNYAmount } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { getServerErrorMessage } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import {
  claim,
  getOffer,
  getWallet,
  kinds,
  usd,
  type Offer,
  type Wallet,
} from './api'
import { couponGroupLabel } from './group'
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
      <main className='bg-muted/40 min-h-screen pt-[var(--app-header-height)]'>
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
  const { t } = useTranslation()
  const labels = useRuleLabels()
  const client = useQueryClient()
  const { available, year } = useNewYearTheme()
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
    <Button render={<a href='/sign-in?redirect=%2Fbenefits' />}>
      {t('Sign in')}
    </Button>
  )
  const link = wallet?.aff
    ? generateAffiliateLink(encodeURIComponent(wallet.aff))
    : ''
  const showInvite = invite.enabled || payment.enabled || spend.enabled
  const hasInviteSection = showInvite || reserved.length > 0
  const newYear = available && year === '2027'
  const qualification = {
    usage: t(
      'First successful paid request in a regular group, including trial credit.'
    ),
    payment: t('First top-up after the cooling-off period.'),
    either: t(
      'First billed request in a regular group or a cleared first top-up.'
    ),
  }[c.qualification]
  let trialLabel =
    preview || wallet?.canClaim ? t('Claim trial credit') : t('Not eligible')
  if (offer.trialFull) trialLabel = t('Daily allocation exhausted')
  if (wallet?.claimed) trialLabel = t('Claimed')
  const trialStatus =
    wallet?.trialState === 'expired' ? t('Expired') : t('Unavailable')
  const dailyLabel = daily.enabled ? t('Check in') : t('Disabled')
  const primary = showInvite
    ? { href: '#invite', label: t('Invite friends') }
    : { href: '#daily', label: labels.daily }
  const welcome = wallet?.canClaim && !offer.trialFull
  const overview = [
    {
      icon: WalletCards,
      label: t('Trial credit'),
      value: usd(balance),
      href: '#welcome',
    },
    {
      icon: CalendarCheck,
      label: labels.daily,
      value: wallet?.daily ? t('Checked in') : dailyLabel,
      href: '#daily',
    },
    {
      icon: Users,
      label: labels.invite,
      value: formatNumber(wallet?.qualified ?? 0),
      href: hasInviteSection ? '#invite' : '#coupons',
    },
    {
      icon: Timer,
      label: t('Group time left'),
      value: duration(active ? active.ends - clock : 0),
      href: '#coupons',
    },
  ]
  const rules = [
    {
      icon: WalletCards,
      title: t('Trial credit'),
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
      title: t('Coupon group'),
      body: t(
        'Activate a coupon and choose its group for an API key. Expired keys stop working.'
      ),
    },
    {
      icon: Calculator,
      title: t('Multiplier'),
      body: t('Model list price × coupon multiplier. Discounts do not stack.'),
    },
  ]
  return (
    <div className='benefit-page mx-auto grid max-w-[1200px] gap-5 px-4 py-6 pb-16 sm:px-6'>
      <section className='bg-card overflow-hidden rounded-3xl border shadow-sm'>
        <div
          className={newYear ? 'benefit-banner is-holiday' : 'benefit-banner'}
        >
          {newYear && <img src='/images/moto-new-year-2027.webp' alt='' />}
          <div className='relative z-10 space-y-4 sm:max-w-[66%]'>
            <span className='inline-flex flex-wrap items-center gap-2 font-semibold'>
              <Gift className='size-4' />
              {newYear ? t('New Year') : t('Benefits center')}
              {preview && (
                <Badge variant='secondary'>
                  {t('Preview')} · {t('Plugin disabled')}
                </Badge>
              )}
            </span>
            <h1 className='text-xl font-bold tracking-tight text-balance sm:text-4xl'>
              {invite.enabled
                ? t('Invite friends to earn {{hours}}h at {{ratio}}×', {
                    hours: formatNumber(invite.hours),
                    ratio: String(invite.ratio),
                  })
                : t('My coupons')}
            </h1>
            <div className='flex flex-wrap gap-2'>
              <Button
                className='border-0 bg-amber-100 text-amber-950 hover:bg-amber-200'
                render={<a href={welcome ? '#welcome' : primary.href} />}
              >
                {welcome ? t('Claim trial credit') : primary.label}
                <ArrowDown />
              </Button>
              <Button
                className='border border-white/40 bg-white/10 text-white hover:bg-white/20'
                render={<a href='#coupons' />}
              >
                <Ticket />
                {t('My coupons')} · {formatNumber(coupons.length)}
              </Button>
            </div>
          </div>
          {!newYear && (
            <div className='benefit-stamp' aria-hidden>
              <Ticket strokeWidth={1.3} />
            </div>
          )}
        </div>
        <div className='grid grid-cols-2 gap-y-4 py-5 lg:grid-cols-4'>
          {overview.map(({ icon: Icon, label, value, href }) => (
            <a
              href={href}
              key={href}
              className='flex min-w-0 items-center gap-3 px-4 hover:text-indigo-500 sm:px-7'
            >
              <Icon className='hidden size-10 shrink-0 rounded-xl bg-indigo-500/10 p-2.5 text-indigo-500 sm:block' />
              <span className='text-muted-foreground text-xs'>
                {label}
                <strong className='text-foreground mt-1 block text-lg'>
                  {wallet ? value : '—'}
                </strong>
              </span>
            </a>
          ))}
        </div>
      </section>
      {!preview && (c.paused || !c.issuing) && (
        <p role='status' className='rounded-xl bg-amber-500/15 p-4'>
          {c.paused
            ? t('Paused')
            : t('Issuance stopped. Existing coupons remain valid.')}
        </p>
      )}
      <div className='grid gap-5 md:grid-cols-2'>
        <section id='welcome' className='benefit-box relative overflow-hidden'>
          <h2>
            <Gift />
            {t('Trial credit')}
          </h2>
          <strong className='text-3xl text-orange-600 dark:text-orange-400'>
            {usd(wallet?.claimed ? balance : c.amount)}
          </strong>
          <p>
            {c.invitedOnly
              ? t('Invited newcomers only.')
              : t('New accounts only.')}{' '}
            {t(
              'Verify your email and pass review to claim once. Valid for {{days}} days.',
              { days: c.days }
            )}
          </p>
          {wallet?.claimed && (
            <p>
              {wallet.trialState === 'active'
                ? duration(wallet.expires - wallet.now - elapsed)
                : trialStatus}
            </p>
          )}
          {preview || wallet ? (
            <Button
              disabled={busy || !wallet?.canClaim || offer.trialFull}
              onClick={() => mutation.mutate({ action: 'trial' })}
            >
              {c.trial ? trialLabel : t('Disabled')}
            </Button>
          ) : (
            signIn
          )}
          <Gift aria-hidden className='benefit-art text-orange-500' />
        </section>
        <section id='daily' className='benefit-box relative overflow-hidden'>
          <h2>
            <CalendarCheck />
            {labels.daily}
          </h2>
          <strong className='text-3xl text-indigo-600 dark:text-indigo-400'>
            {formatNumber(daily.hours)} {t('hours')} · {daily.ratio}×
          </strong>
          <p>
            {t('List price cap')} {usd(daily.cap)} ·{' '}
            {t('Resets at midnight Beijing time.')}
          </p>
          {preview || wallet ? (
            <Button
              disabled={busy || !daily.enabled || !c.issuing || wallet?.daily}
              onClick={() => mutation.mutate({ action: 'daily' })}
            >
              {overview[1].value}
            </Button>
          ) : (
            signIn
          )}
          <CalendarCheck aria-hidden className='benefit-art text-indigo-500' />
        </section>
      </div>
      {hasInviteSection && (
        <section id='invite' className='benefit-box'>
          <h2>
            <Users />
            {t('Invite friends')}{' '}
            <Badge variant='secondary'>
              {labels.invite} {formatNumber(wallet?.qualified ?? 0)} /{' '}
              {formatNumber(wallet?.invited ?? 0)}
            </Badge>
          </h2>
          <p>
            {t(
              'New friends must register with your link, verify email and pass review.'
            )}{' '}
            {qualification}{' '}
            {t('Up to {{count}} referral rewards per day.', {
              count: c.maxInvites,
            })}
          </p>
          {offer.inviteFull && (
            <Badge variant='outline'>{t('Daily allocation exhausted')}</Badge>
          )}
          {!preview && !wallet && signIn}
          {wallet && !link && t('Unavailable')}
          {link && (
            <div className='bg-muted flex w-full flex-wrap items-center gap-3 rounded-xl p-3'>
              <code className='min-w-0 flex-1 truncate px-2 text-sm'>
                {link}
              </code>
              <CopyButton size='default' variant='default' value={link}>
                {t('Copy link')}
              </CopyButton>
            </div>
          )}
          <div className='grid w-full gap-3 sm:grid-cols-[repeat(auto-fit,minmax(210px,1fr))]'>
            {kinds
              .filter((k) => k !== 'daily' && c.rules[k].enabled)
              .map((k) => {
                const rule = c.rules[k]
                return (
                  <div
                    key={k}
                    className='grid gap-2 rounded-xl border border-indigo-500/20 bg-indigo-500/5 p-4'
                  >
                    <strong>
                      {labels[k]}{' '}
                      {k === 'payment' && formatCNYAmount(c.firstPayment)}{' '}
                      {k === 'spend' && usd(c.spend)}
                    </strong>
                    <span className='text-lg font-semibold'>
                      {formatNumber(rule.hours)} {t('hours')} · {rule.ratio}×
                    </span>
                    <p>
                      {t('List price cap')} {usd(rule.cap)}
                    </p>
                  </div>
                )
              })}
          </div>
          {reserved.map((ticket) => (
            <div
              key={ticket.id}
              className='flex w-full flex-wrap items-center justify-between gap-3 border-t pt-3'
            >
              <span>
                {labels[ticket.kind]} · {ticket.ratio}× ·{' '}
                {formatNumber(ticket.hours)} {t('hours')} ·{' '}
                {usd(ticket.limit / unit)} · {duration(ticket.deadline - clock)}
              </span>
              <Button
                disabled={busy}
                onClick={() =>
                  mutation.mutate({ action: 'claim', id: ticket.id })
                }
              >
                {t('Claim coupon')}
              </Button>
            </div>
          ))}
        </section>
      )}
      <section id='coupons' className='benefit-box'>
        <h2>
          <Ticket />
          {t('My coupons')}
        </h2>
        <p>
          {t('Queue coupons with the same group and multiplier.')}{' '}
          {t('Daily limit')} {usd(c.dailyCap)} · {t('Concurrency')}{' '}
          {formatNumber(c.concurrency)} · {formatNumber(c.rpm)} RPM
        </p>
        {!coupons.length && (
          <div className='text-muted-foreground w-full rounded-xl border border-dashed p-7 text-center'>
            {preview || wallet ? t('No coupons yet') : signIn}
          </div>
        )}
        {coupons.map((ticket) => {
          const ready = ticket.state === 'ready'
          const running = active?.id === ticket.id
          const activation = running ? ticket.ends : ticket.starts
          const status = running ? t('Group time left') : t('Queued')
          const end = ready ? ticket.deadline : activation
          return (
            <article
              key={ticket.id}
              className='bg-muted/40 flex w-full flex-wrap items-center justify-between gap-4 rounded-xl border border-dashed p-4'
            >
              <div className='grid min-w-0 gap-2 wrap-anywhere'>
                <strong>
                  {labels[ticket.kind]} · {formatNumber(ticket.hours)}{' '}
                  {t('hours')} · {ticket.ratio}×
                </strong>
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
                <Button render={<Link to='/keys' />}>
                  <Check />
                  {t('API Keys')}
                </Button>
              )}
            </article>
          )
        })}
        <p>
          {t(
            'Coupon requests support Chat Completions, Responses and Messages only.'
          )}
        </p>
      </section>
      <section className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
        {rules.map(({ icon: Icon, title, body }) => (
          <article
            key={title}
            className='bg-card space-y-2 rounded-xl border p-5'
          >
            <Icon className='size-5 text-indigo-500' />
            <h3 className='font-semibold'>{title}</h3>
            <p className='text-muted-foreground text-sm'>{body}</p>
          </article>
        ))}
      </section>
      <Community settings={c} />
    </div>
  )
}
