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
  useInfiniteQuery,
  useIsFetching,
  useQueryClient,
} from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { RefreshCw, Ticket as TicketIcon, Tickets } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatTimestamp } from '@/lib/format'
import { useAuthStore } from '@/stores/auth-store'

import {
  getCouponHistory,
  usd,
  type Offer,
  type PastCoupon,
  type Ticket,
  type Wallet,
} from './api'
import { duration, type CouponTab, type groupCoupons } from './coupons'
import { couponGroupLabel } from './group'
import { useRuleLabels } from './use-rule-labels'

type WalletProps = {
  offer: Offer
  wallet?: Wallet
  coupons: ReturnType<typeof groupCoupons>
  clock: number
  tab: CouponTab
  onTabChange: (tab: CouponTab) => void
  busy: boolean
  onActivate: (id: number) => void
  emptyAction: ReactNode
}

export function CouponWallet({
  offer,
  wallet,
  coupons,
  clock,
  tab,
  onTabChange,
  busy,
  onActivate,
  emptyAction,
}: WalletProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const labels = useRuleLabels()
  const client = useQueryClient()
  const refreshing = useIsFetching({ queryKey: ['benefits'] }) > 0
  const userId = useAuthStore((s) => s.auth.user?.id)
  const { campaign, unit } = offer
  const { ready, activated, active, expired } = coupons
  // A paused campaign has no fixed wall-clock deadline until it resumes.
  const clockOffset =
    wallet && !campaign.paused ? wallet.now - wallet.clock : undefined
  const readyHours = ready.reduce((total, ticket) => total + ticket.hours, 0)
  const expiredCount = wallet?.expiredCount ?? 0
  const historyCount = wallet?.historyCount ?? 0
  const total = ready.length + activated.length + expired.length + historyCount
  const tabs = [
    { value: 'ready', label: t('Awaiting activation'), count: ready.length },
    { value: 'active', label: t('Activated'), count: activated.length },
    {
      value: 'expired',
      label: t('Expired'),
      count: expired.length + expiredCount,
    },
    { value: 'all', label: t('All'), count: total },
  ] as const
  const filter = tab === 'expired' ? 'expired' : 'all'
  const pastCount = filter === 'expired' ? expiredCount : historyCount
  const showHistory =
    (tab === 'expired' || tab === 'all') && pastCount > 0 && !!wallet
  const history = useInfiniteQuery({
    queryKey: ['benefits', 'history', userId, filter, pastCount],
    enabled: showHistory,
    initialPageParam: 0,
    queryFn: ({ pageParam }) => getCouponHistory(filter, pageParam),
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, page) => n + page.length, 0)
      return loaded < pastCount ? last.at(-1)?.id : undefined
    },
  })
  const visible: (Ticket | PastCoupon)[] = []
  if (tab === 'ready' || tab === 'all') visible.push(...ready)
  if (tab === 'active' || tab === 'all') visible.push(...activated)
  if (tab === 'expired' || tab === 'all') visible.push(...expired)
  if (showHistory && history.data) {
    // The history request can see a later expiration than the wallet snapshot.
    const currentIds = new Set(wallet.tickets?.map((ticket) => ticket.id))
    for (const page of history.data.pages) {
      visible.push(...page.filter((ticket) => !currentIds.has(ticket.id)))
    }
  }
  const emptyTitles = {
    ready: t('No coupons awaiting activation'),
    active: t('No activated coupons'),
    expired: t('No expired coupons'),
    all: t('No coupons yet'),
  }
  return (
    <section id='coupons' className='panel'>
      <div className='between section-title'>
        <h2>
          <span className='square'>
            <TicketIcon />
          </span>
          {t('My coupons')}
        </h2>
        <Button
          variant='outline'
          size='sm'
          className='btn refresh-coupons'
          disabled={!wallet || refreshing}
          onClick={() =>
            void client.invalidateQueries({ queryKey: ['benefits'] })
          }
        >
          <RefreshCw
            className={refreshing ? 'motion-safe:animate-spin' : undefined}
          />
          {t('Refresh')}
        </Button>
      </div>
      <p className='wallet-intro'>
        {t('The countdown starts when you activate a coupon.')}{' '}
        {t('Queue coupons with the same group and multiplier.')}
      </p>
      <Tabs
        value={tab}
        onValueChange={(value) => {
          const selected = tabs.find((item) => item.value === value)
          if (selected) onTabChange(selected.value)
        }}
      >
        <div className='between wallet-controls'>
          <TabsList aria-label={t('My coupons')} className='coupon-tabs'>
            {tabs.map(({ value, label, count }) => (
              <TabsTrigger value={value} key={value}>
                {label} <span>{formatNumber(count, locale)}</span>
              </TabsTrigger>
            ))}
          </TabsList>
          <Badge className='tag ready-total'>
            {t('Pending coupons: {{total}} · {{hours}}h total', {
              total: formatNumber(ready.length, locale),
              hours: formatNumber(readyHours, locale),
            })}
          </Badge>
        </div>
        <TabsContent key={tab} value={tab}>
          {visible.length > 0 && (
            <div className='coupon-grid'>
              {visible.map((ticket) => (
                <CouponCard
                  key={ticket.id}
                  ticket={ticket}
                  active={active}
                  clock={clock}
                  clockOffset={clockOffset}
                  unit={unit}
                  busy={busy}
                  onActivate={onActivate}
                />
              ))}
            </div>
          )}
          {!visible.length && !showHistory && (
            <EmptyState
              className='empty-bag'
              icon={Tickets}
              title={total ? emptyTitles[tab] : t('No coupons yet')}
              description={
                !total
                  ? t('Check-in and referral coupons appear here.')
                  : undefined
              }
              action={!total || tab === 'ready' ? emptyAction : undefined}
            />
          )}
          {showHistory && history.isPending && <LoadingState />}
          {showHistory && history.isError && (
            <ErrorState onRetry={() => void history.refetch()} />
          )}
          {showHistory && history.hasNextPage && (
            <Button
              className='btn mx-auto mt-4 flex'
              variant='outline'
              disabled={history.isFetching}
              onClick={() => void history.fetchNextPage()}
            >
              {t('Load more')}
            </Button>
          )}
        </TabsContent>
      </Tabs>
      <div className='wallet-foot'>
        <small>
          {t(
            'Coupon requests support Chat Completions, Responses and Messages only.'
          )}
        </small>
        <small>
          {labels.daily} · {t('List price cap')} {usd(campaign.rules.daily.cap)}{' '}
          · {t('Daily limit')} {usd(campaign.dailyCap)} · {t('Concurrency')}{' '}
          {formatNumber(campaign.concurrency, locale)} ·{' '}
          {formatNumber(campaign.rpm, locale)} RPM
        </small>
      </div>
    </section>
  )
}

type CardProps = Pick<WalletProps, 'clock' | 'busy' | 'onActivate'> & {
  ticket: Ticket | PastCoupon
  active?: Ticket
  clockOffset?: number
  unit: number
}

function CouponCard({
  ticket,
  active,
  clock,
  clockOffset,
  unit,
  busy,
  onActivate,
}: CardProps) {
  const { t, i18n } = useTranslation()
  const labels = useRuleLabels()
  const running = active?.id === ticket.id
  const status = {
    ready: t('Awaiting activation'),
    active: running ? t('Activated') : t('Queued'),
    expired: t('Expired'),
    revoked: t('Revoked'),
    used: t('Used up'),
  }
  if (ticket.state === 'reserved') return null
  const live = ticket.state === 'ready' || ticket.state === 'active'
  const incompatible =
    live &&
    active &&
    (active.route !== ticket.route || active.ratio !== ticket.ratio)
  return (
    <article className='voucher' data-state={ticket.state}>
      <div className='face'>
        <b>{ticket.ratio}×</b>
        <span>
          {formatNumber(
            ticket.hours,
            toIntlLocale(i18n.resolvedLanguage || i18n.language)
          )}{' '}
          {t('hours')}
        </span>
      </div>
      <div className='meta'>
        <div className='between'>
          <h3>{labels[ticket.kind]}</h3>
          <Badge className='tag'>{status[ticket.state]}</Badge>
        </div>
        {ticket.claimedAt > 0 && (
          <p>
            {t('Claimed at')} {formatTimestamp(ticket.claimedAt).slice(0, 16)}
          </p>
        )}
        {ticket.state === 'ready' &&
          (clockOffset === undefined ? (
            <p>
              {t('Activate within')} {duration(ticket.deadline - clock)}
            </p>
          ) : (
            <p>
              {t('Activate by')}{' '}
              {formatTimestamp(ticket.deadline + clockOffset).slice(0, 16)}
            </p>
          ))}
        {ticket.state === 'active' && (
          <p>
            {running ? t('Time remaining') : t('Starts in')}{' '}
            {duration((running ? ticket.ends : ticket.starts) - clock)}
          </p>
        )}
        {live && (
          <p className='max-h-24 overflow-y-auto'>
            {couponGroupLabel(ticket.route)} ·{' '}
            {ticket.models.join(', ') || t('No models available')}
          </p>
        )}
        <p>
          {t('List price cap')} {usd(ticket.used / unit)} /{' '}
          {usd(ticket.limit / unit)}
        </p>
        {ticket.state === 'ready' && (
          <Button
            className='btn primary'
            disabled={busy || !ticket.models.length || incompatible}
            onClick={() => onActivate(ticket.id)}
          >
            {active ? t('Queue coupon') : t('Activate coupon')}
          </Button>
        )}
        {running && live && !busy && ticket.models.length > 0 && (
          <Link
            className={buttonVariants({ className: 'btn primary' })}
            to='/keys'
          >
            {t('API Keys')}
          </Link>
        )}
      </div>
    </article>
  )
}
