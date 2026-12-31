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
  ArrowRight,
  ArrowUpRight,
  Check,
  Gift,
  Sparkles,
  Star,
  UsersRound,
  Wallet,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { toIntlLocale } from '@/i18n/languages'
import { formatUSDAmount } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { useAuthStore } from '@/stores/auth-store'

import { base, getNewYearProgress, openPacket, type EventData } from './api'
import { Countdown } from './event-view'
import { useEventEnded } from './use-event-ended'

import './new-year.css'

const prizes = [
  [0.5, 50],
  [1, 40],
  [2, 8],
  [5, 1],
  [10, 1],
] as const

export function NewYearView({
  data,
  receivedAt,
  preview = false,
}: {
  data: EventData
  receivedAt: number
  preview?: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const money = (amount: number) =>
    formatUSDAmount(amount, {
      locale,
      abbreviate: false,
      digitsLarge: 2,
      digitsSmall: 2,
    })
  const user = useAuthStore((s) => s.auth.user)
  const { event, now } = data
  const upcoming = now < event.starts_at
  const ended = useEventEnded(event.ends_at, now, receivedAt, preview)
  const live = !upcoming && !ended && !preview
  const [amount, setAmount] = useState(event.recommended)
  const tier =
    event.tiers.find((item) => item.amount === amount) ?? event.tiers[0]
  const purchase =
    live && data.store_enabled
      ? `${base}/buy/${event.slug}/${tier.amount}?revision=${data.revision}`
      : undefined
  const client = useQueryClient()
  const progressKey = ['events', 'new-year', user?.id]
  const progress = useQuery({
    queryKey: progressKey,
    queryFn: getNewYearProgress,
    enabled: !!user && !preview && !upcoming,
    refetchInterval: live ? 30000 : false,
  })
  const personal = preview || upcoming ? undefined : progress.data
  const invitation = personal?.code
  const pairs = personal?.pairs ?? []
  const own = pairs.find((pair) => pair.days)
  const open = useMutation({
    mutationFn: openPacket,
    onSuccess: ({ prize }) =>
      toast.success(
        t('You each received {{amount}}!', { amount: money(prize) })
      ),
    onError: (error) => handleServerError(error),
    onSettled: () => client.invalidateQueries({ queryKey: progressKey }),
  })
  const signIn = `/sign-in?redirect=${encodeURIComponent(`/events/${event.slug}`)}`
  let purchaseLabel = t('Buy a code')
  if (ended) purchaseLabel = t('Event ended')
  if (live && !data.store_enabled) purchaseLabel = t('Store unavailable')
  return (
    <div className='ny27' lang={locale}>
      <header className='ny-hero'>
        <img
          src={event.image}
          alt=''
          fetchPriority='high'
          width='1942'
          height='810'
        />
        <div className='ny-width'>
          <div className='ny-intro'>
            <div className='ny-kicker'>
              <Sparkles aria-hidden />
              {t('New Year 2027')}
            </div>
            <h1>
              {t('Invite friends')}
              <br />
              <span>{t('Share a red packet')}</span>
            </h1>
            <p>{t('January 1–3, 2027 · Beijing time')}</p>
            <div className='ny-actions'>
              {ended ? (
                <strong>{t('Event ended')}</strong>
              ) : (
                <>
                  {invitation ? (
                    <CopyButton
                      value={`${window.location.origin}/sign-up?aff=${encodeURIComponent(invitation)}`}
                      aria-label={t('Copy referral link')}
                      variant='default'
                      size='lg'
                      className='ny-gold'
                    >
                      {t('Copy referral link')}
                    </CopyButton>
                  ) : (
                    <Button
                      size='lg'
                      className='ny-gold'
                      disabled={!live || (!!user && progress.isPending)}
                      render={live && !user ? <a href={signIn} /> : undefined}
                      onClick={() => {
                        if (user && live) void progress.refetch()
                      }}
                    >
                      {user && progress.isError
                        ? t('Retry')
                        : t('Invite friends')}
                      <ArrowRight aria-hidden />
                    </Button>
                  )}
                  <Countdown
                    until={upcoming ? event.starts_at : event.ends_at}
                    now={now}
                    receivedAt={receivedAt}
                    upcoming={upcoming}
                  />
                </>
              )}
            </div>
          </div>
        </div>
      </header>
      <div className='ny-width ny-content'>
        <nav className='ny-tickets' aria-label={t('New Year 2027')}>
          <a href='#ny-challenge'>
            <Gift aria-hidden />
            <span>
              {t('Newcomer gift')}
              <b>{money(0.5)}</b>
            </span>
          </a>
          <a href='#ny-referral'>
            <UsersRound aria-hidden />
            <span>
              {t('Referral rebate')}
              <b>10%</b>
            </span>
          </a>
          <a href='#ny-topup'>
            <Wallet aria-hidden />
            <span>
              {t('Top-up bonus')}
              <b>+5%</b>
            </span>
          </a>
        </nav>
        <section className='ny-challenge' id='ny-challenge'>
          <div className='ny-paper ny-steps'>
            <h2>{t('Three days, one shared red packet')}</h2>
            <p>
              {t(
                'Friends who join through your link get {{amount}}. Only the highest signup gift applies.',
                { amount: money(0.5) }
              )}
            </p>
            <p>
              {t(
                'On the first day your friend uses 1M tokens and spends at least {{minimum}}, you each earn {{reward}}.',
                { minimum: money(0.1), reward: money(0.2) }
              )}
            </p>
            <div className='ny-days'>
              {[1, 2, 3].map((day) => {
                const stats = own?.days?.[day - 1]
                const today =
                  Math.floor((now - event.starts_at) / 86400) === day - 1
                return (
                  <div
                    key={day}
                    className='ny-day'
                    data-met={stats?.met}
                    aria-current={today ? 'date' : undefined}
                  >
                    <div>
                      <b>
                        {t('Jan {{day}}', { day: formatNumber(day, locale) })}
                      </b>
                      {stats?.met ? (
                        <Check aria-label={t('Completed')} />
                      ) : (
                        <Star aria-hidden />
                      )}
                    </div>
                    {stats ? (
                      <>
                        <strong>{formatNumber(stats.tokens, locale)}</strong>
                        <small>
                          {t('Tokens')} · {money(stats.spent)}
                        </small>
                        <Progress
                          aria-label={t('Jan {{day}}', {
                            day: formatNumber(day, locale),
                          })}
                          value={Math.min(
                            100,
                            stats.tokens / 10000,
                            stats.spent * 1000
                          )}
                        />
                      </>
                    ) : (
                      <>
                        <strong>{t('1M tokens')}</strong>
                        <small>≥ {money(0.1)}</small>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
            <p>
              <strong>
                {t(
                  'Meet the goal on all three dates and spend {{total}} in total to unlock a packet.',
                  { total: money(3) }
                )}
              </strong>
            </p>
            {own?.days && (
              <p>
                {t('Total spend')}{' '}
                {money(own.days.reduce((sum, day) => sum + day.spent, 0))} /{' '}
                {money(3)}
              </p>
            )}
            <small>
              {t(
                'Join on Jan 2 or 3 and you can still earn the signup and first-day gifts.'
              )}
            </small>
          </div>
          <div className='ny-packet'>
            <div className='ny-seal' aria-hidden>
              <Sparkles />
            </div>
            <h2>{t('Lucky red packet')}</h2>
            <div className='ny-prizes'>
              {prizes.map(([value, count]) => (
                <div key={value}>
                  <b>{money(value)}</b>
                  <span>× {formatNumber(count, locale)}</span>
                </div>
              ))}
            </div>
            <p>
              {t(
                'Every packet wins. Either of you can open it and both get the same amount. Unopened packets are paid after the event.'
              )}
            </p>
          </div>
        </section>
        <section className='ny-status'>
          <strong>
            {t('First 100 eligible pairs · Up to 10 per inviter')}
          </strong>
          {personal && (
            <span>
              {t('{{remaining}} spots left', {
                remaining: formatNumber(personal.remaining, locale),
              })}
            </span>
          )}
          <p>
            {t(
              'Only billed calls count. Progress updates after usage sync and eligibility checks.'
            )}
          </p>
          {!preview && progress.isError && (
            <ErrorState onRetry={() => void progress.refetch()} />
          )}
          {pairs.map((pair) => (
            <div key={pair.slot} className='ny-row'>
              <strong>
                {pair.days
                  ? t('My challenge')
                  : t('Friend #{{number}}', {
                      number: formatNumber(pair.slot, locale),
                    })}
              </strong>
              <span>
                {t('{{days}} of 3 days', {
                  days: formatNumber(pair.completed, locale),
                })}
              </span>
              {pair.first && (
                <span>
                  + {money(0.2)} <Check aria-label={t('Credited')} />
                </span>
              )}
              {pair.prize > 0 ? (
                <b>
                  <Gift aria-hidden /> + {money(pair.prize)}
                </b>
              ) : (
                pair.ready &&
                live && (
                  <Button
                    className='ny-gold'
                    disabled={open.isPending}
                    onClick={() => open.mutate(pair.slot)}
                  >
                    {t('Open red packet')}
                  </Button>
                )
              )}
            </div>
          ))}
        </section>
        <section className='ny-paper ny-referral' id='ny-referral'>
          <b>10%</b>
          <div>
            <h2>{t('Referral rebate')}</h2>
            <p>
              {t(
                'New referrals lock in 10% of eligible payments for 90 days. Up to {{cap}} per friend, with a 24-hour hold.',
                { cap: money(100) }
              )}
            </p>
          </div>
          <Button
            disabled={preview}
            className='ny-red'
            render={<a href={preview ? undefined : '/referrals'} />}
          >
            {t('Referral program')}
            <ArrowUpRight />
          </Button>
        </section>
        <section className='ny-paper ny-topup' id='ny-topup'>
          <h2>
            {t('Top-up bonus')} <b>+5%</b>
          </h2>
          <p>
            {t(
              'Redeem a standard CNY sale code during the event. Existing bonuses count toward the 5%. Gift codes are excluded.'
            )}
          </p>
          <div className='ny-tiers'>
            {event.tiers.map((choice) => (
              <Button
                key={choice.amount}
                variant='outline'
                aria-pressed={choice.amount === tier.amount}
                onClick={() => setAmount(choice.amount)}
              >
                <b>¥{formatNumber(choice.amount, locale)}</b>
                <span>+ {money(choice.bonus)}</span>
              </Button>
            ))}
          </div>
          <div className='ny-checkout'>
            <div>
              {t('You receive')} <b>{money(tier.amount + tier.bonus)}</b>
            </div>
            <Button
              disabled={preview}
              className='ny-wallet'
              variant='ghost'
              render={<a href={preview ? undefined : '/wallet'} />}
            >
              {t('Redeem in wallet')}
            </Button>
            <Button
              className='ny-red'
              disabled={!purchase}
              render={
                <a href={purchase} target='_blank' rel='noopener noreferrer' />
              }
            >
              {purchaseLabel}
              <ArrowUpRight />
            </Button>
          </div>
        </section>
      </div>
    </div>
  )
}
