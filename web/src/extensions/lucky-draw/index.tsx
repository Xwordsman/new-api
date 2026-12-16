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
import { BookOpen, Gift, History, RefreshCw, Trophy } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Turnstile } from '@/components/turnstile'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useIsAdmin } from '@/hooks/use-admin'
import { useStatus } from '@/hooks/use-status'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { useAuthStore } from '@/stores/auth-store'

import {
  DRAW_QUERY_KEY,
  getDrawDashboard,
  getDrawData,
  recoverDraw,
  submitDraw,
} from './api'
import { DrawSummary } from './components/draw-summary'
import { DrawTable } from './components/draw-table'
import { PrizeWheel } from './components/prize-wheel'
import { useDrawStore } from './draw-store'
import type { DrawRecord, Winner } from './types'

import '@/styles/lucky-draw.css'

type HistoryRow = Pick<
  DrawRecord,
  'id' | 'user_id' | 'prize_name' | 'quota_awarded' | 'created_at'
> & { username?: string }

export function LuckyDrawPage() {
  const userId = useAuthStore((state) => state.auth.user?.id)
  if (!userId) return <LoadingState />
  return <DrawPageContent key={userId} userId={userId} />
}

function DrawPageContent(props: { userId: number }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const client = useQueryClient()
  const isAdmin = useIsAdmin()
  const historyTitle = isAdmin ? t('All draw records') : t('My draw history')
  const { status } = useStatus()
  const request = useDrawStore((s) => s.requests[props.userId])
  const remember = useDrawStore((s) => s.remember)
  const forget = useDrawStore((s) => s.forget)
  const [verificationOpen, setVerificationOpen] = useState(false)
  const [token, setToken] = useState('')
  const [challenge, setChallenge] = useState(0)
  const [discardOpen, setDiscardOpen] = useState(false)
  const dashboard = useQuery({
    queryKey: [...DRAW_QUERY_KEY, 'dashboard', props.userId],
    queryFn: getDrawDashboard,
    refetchInterval: 60_000,
  })
  const recovery = useQuery({
    queryKey: [...DRAW_QUERY_KEY, 'result', props.userId, request?.key],
    queryFn: () => (request ? recoverDraw(request.key) : Promise.resolve(null)),
    enabled: !!request,
  })
  const data = dashboard.data
  const winners = useQuery({
    queryKey: [...DRAW_QUERY_KEY, 'winners', props.userId],
    queryFn: () => getDrawData<Winner[]>('winners'),
    enabled: !!data?.rules.enabled && data.rules.show_winners,
  })
  const draw = useMutation({
    mutationFn: submitDraw,
    retry: false,
    onSuccess: (result) => {
      client.setQueryData(
        [...DRAW_QUERY_KEY, 'result', props.userId, result.record.request_key],
        result
      )
      remember(props.userId, {
        key: result.record.request_key,
        version: result.record.settings_version,
        resolved: true,
      })
      setVerificationOpen(false)
      void client.invalidateQueries({ queryKey: ['account-balance'] })
    },
    onSettled: () => {
      setToken('')
      setChallenge((c) => c + 1)
      void client.invalidateQueries({ queryKey: DRAW_QUERY_KEY })
    },
  })
  const result = draw.isPending
    ? undefined
    : (draw.data ?? recovery.data ?? undefined)
  const pendingRequest = !!request && !recovery.data && !draw.data
  const busy = draw.isPending || (!!request && recovery.isFetching)
  function startDraw(proof?: string) {
    if (!data || busy || !data.drawable || recovery.isError) return
    const active =
      pendingRequest && request
        ? request
        : {
            key: crypto.randomUUID(),
            version: data.rules.version,
            resolved: false,
          }
    remember(props.userId, active)
    draw.mutate({
      request_key: active.key,
      version: active.version,
      turnstile: proof,
    })
  }
  const quota = (value: number) =>
    formatQuotaWithCurrency(value, { locale, abbreviate: false })
  const date = (value: number) =>
    value ? new Date(value * 1000).toLocaleString(locale) : t('Unlimited')

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title
        icon={Gift}
        eyebrow='LUCKY DRAW'
        description={t(
          'Recharge to earn chances. Every draw wins wallet credit, and unused chances never expire.'
        )}
      >
        {t('Lucky draw')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Button
          variant='outline'
          size='sm'
          disabled={busy || dashboard.isFetching}
          onClick={() =>
            void client.invalidateQueries({ queryKey: DRAW_QUERY_KEY })
          }
        >
          <RefreshCw aria-hidden='true' />
          {t('Refresh')}
        </Button>
        {data?.rules.enabled && (
          <Dialog
            title={t('Prize pool and rules')}
            trigger={
              <Button variant='outline' size='sm'>
                <BookOpen aria-hidden='true' />
                {t('Prize pool and rules')}
              </Button>
            }
            bodyClassName='space-y-4'
          >
            <ul className='text-muted-foreground space-y-2 text-sm'>
              <li>
                {t('Recharge amount per chance')}: {data.rules.currency}{' '}
                {data.rules.threshold_amount}
              </li>
              <li>
                {t(
                  'Unused chances accumulate and never expire. There is no daily reset.'
                )}
              </li>
              <li>
                {t('Activity period')}: {date(data.rules.starts_at)} —{' '}
                {date(data.rules.ends_at)}
              </li>
              <li>
                {t(
                  'Sold recharge codes count at their sale amount. Gifts and wallet rewards do not count. Refunds revoke the corresponding chances.'
                )}
              </li>
              <li>
                {t(
                  data.rules.include_subscriptions
                    ? 'Verified external subscription payments are included.'
                    : 'Subscription payments are excluded.'
                )}
              </li>
              <li>
                {t(
                  'If any prize cannot be honored, drawing pauses without changing the odds.'
                )}
              </li>
              {(data.rules.daily_budget_quota > 0 ||
                data.rules.total_budget_quota > 0 ||
                data.rules.user_cap_quota > 0) && (
                <li>
                  {t('Daily prize budget')}:{' '}
                  {data.rules.daily_budget_quota
                    ? quota(data.rules.daily_budget_quota)
                    : t('Unlimited')}{' '}
                  · {t('Total prize budget')}:{' '}
                  {data.rules.total_budget_quota
                    ? quota(data.rules.total_budget_quota)
                    : t('Unlimited')}{' '}
                  · {t('Per-user reward cap')}:{' '}
                  {data.rules.user_cap_quota
                    ? quota(data.rules.user_cap_quota)
                    : t('Unlimited')}
                </li>
              )}
            </ul>
            <ul className='divide-y' aria-label={t('Prize pool')}>
              {data.rules.prizes.map((p) => (
                <li
                  key={p.id}
                  className='flex flex-wrap items-center justify-between gap-2 py-3 text-sm'
                >
                  <span className='flex min-w-0 items-center gap-2'>
                    <span
                      aria-hidden='true'
                      className='size-2.5 shrink-0 rounded-full'
                      style={{ backgroundColor: p.color }}
                    />
                    <span className='break-all'>{t(p.name)}</span>
                  </span>
                  <span>{quota(p.quota)}</span>
                </li>
              ))}
            </ul>
          </Dialog>
        )}
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <div className='@container/draw space-y-5 pb-6'>
          {dashboard.isPending && <LoadingState />}
          {dashboard.isError && !data && (
            <ErrorState onRetry={() => void dashboard.refetch()} />
          )}
          {data && (
            <>
              <div className='grid gap-5 @3xl/draw:grid-cols-2'>
                <Card
                  role='region'
                  aria-label={t('Prize wheel')}
                  data-card-hover='false'
                  className='min-w-0 justify-center py-0'
                >
                  <CardContent className='draw-stage relative flex flex-1 flex-col items-center justify-center gap-4 px-7 py-9'>
                    {!data.rules.enabled && (
                      <EmptyState
                        icon={Gift}
                        title={t('Lucky draw is not enabled')}
                        description={t(
                          'Previous rewards remain in your wallet.'
                        )}
                      />
                    )}
                    {(data.rules.enabled || result) && (
                      <>
                        <PrizeWheel
                          prizes={data.rules.prizes}
                          result={result}
                          animate={!!draw.data && !draw.data.replay}
                          pending={draw.isPending}
                          disabled={!data.drawable || busy || recovery.isError}
                          onDraw={() => {
                            if (data.verification_required) {
                              setToken('')
                              setChallenge((c) => c + 1)
                              setVerificationOpen(true)
                            } else startDraw()
                          }}
                        />
                        {recovery.isError && (
                          <ErrorState onRetry={() => void recovery.refetch()} />
                        )}
                        <div className='relative space-y-3 text-center empty:hidden'>
                          {data.reason && (
                            <p
                              className='text-muted-foreground text-sm'
                              role='status'
                            >
                              {t(data.reason)}
                            </p>
                          )}
                          {pendingRequest && !busy && (
                            <p className='text-muted-foreground text-sm'>
                              {t(
                                'An unfinished draw was found. Retry to recover the same result.'
                              )}
                            </p>
                          )}

                          {pendingRequest && !busy && !recovery.isError && (
                            <Button
                              variant='ghost'
                              onClick={() => setDiscardOpen(true)}
                            >
                              {t('Discard unfinished draw')}
                            </Button>
                          )}
                        </div>
                      </>
                    )}
                  </CardContent>
                </Card>
                <DrawSummary data={data} />
              </div>
              <Card
                role='region'
                aria-label={historyTitle}
                data-card-hover='false'
                className='sm:p-6'
              >
                <CardHeader className='flex items-center justify-between sm:px-0'>
                  <CardTitle className='flex items-center gap-2 text-base'>
                    <History
                      aria-hidden='true'
                      className='text-chart-1 size-5'
                    />
                    {historyTitle}
                  </CardTitle>
                  {data.rules.enabled &&
                    data.rules.show_winners &&
                    !!winners.data?.length && (
                      <Dialog
                        title={t('Recent winners')}
                        trigger={
                          <Button variant='outline' size='sm'>
                            <Trophy aria-hidden='true' />
                            {t('Recent winners')}
                          </Button>
                        }
                      >
                        <ul className='grid gap-3 sm:grid-cols-2'>
                          {winners.data.map((w) => (
                            <li className='text-sm' key={w.id}>
                              {w.participant} · {t(w.prize_name)} ·{' '}
                              {quota(w.quota_awarded)}
                            </li>
                          ))}
                        </ul>
                      </Dialog>
                    )}
                </CardHeader>
                <CardContent className='sm:px-0'>
                  <DrawTable<HistoryRow>
                    key={isAdmin ? 'site-history' : 'history'}
                    resource={isAdmin ? 'site-history' : 'history'}
                    userId={isAdmin ? undefined : props.userId}
                    getRowKey={(r) => r.id}
                    columns={[
                      {
                        id: 'date',
                        header: t('Time'),
                        className: isAdmin ? 'w-[30%]' : 'w-[46%] sm:w-1/3',
                        cellClassName: 'whitespace-normal',
                        cell: (r) => (
                          <div className='wrap-anywhere'>
                            {date(r.created_at)}
                            <span
                              className={
                                isAdmin
                                  ? 'text-muted-foreground block text-xs'
                                  : 'text-muted-foreground block sm:hidden'
                              }
                              data-table-text='secondary'
                            >
                              #{r.id}
                            </span>
                          </div>
                        ),
                      },
                      {
                        id: 'prize',
                        header: t('Prize'),
                        className: isAdmin ? 'w-[22%]' : 'max-sm:w-1/4',
                        cell: (r) => (
                          <div className='flex items-center gap-2'>
                            <Gift
                              aria-hidden='true'
                              className='text-chart-1 hidden size-4 shrink-0 sm:block'
                            />
                            <span className='wrap-anywhere whitespace-normal'>
                              {t(r.prize_name)}
                            </span>
                          </div>
                        ),
                      },
                      {
                        id: 'amount',
                        header: t('Wallet credit'),
                        className: isAdmin ? 'w-[23%]' : 'w-[29%] sm:w-1/4',
                        cellClassName:
                          'text-teal-700 dark:text-teal-300 whitespace-normal wrap-anywhere',
                        cell: (r) => (
                          <span>
                            {r.quota_awarded > 0 && '+'}
                            {quota(r.quota_awarded)}
                          </span>
                        ),
                      },
                      isAdmin
                        ? {
                            id: 'user',
                            header: t('User'),
                            cellClassName: 'whitespace-normal wrap-anywhere',
                            cell: (r) => (
                              <>
                                <span>{r.username}</span>
                                <span className='text-muted-foreground block text-xs'>
                                  #{r.user_id}
                                </span>
                              </>
                            ),
                          }
                        : {
                            id: 'id',
                            header: t('Draw ID'),
                            className: 'hidden text-right sm:table-cell',
                            cellClassName:
                              'text-muted-foreground hidden text-right sm:table-cell',
                            cell: (r) => <span>#{r.id}</span>,
                          },
                    ]}
                  />
                </CardContent>
              </Card>
            </>
          )}
        </div>
        <ConfirmDialog
          open={discardOpen}
          onOpenChange={setDiscardOpen}
          title={t('Discard unfinished draw')}
          desc={t(
            'Check once more for a saved result before discarding. Existing rewards and attempts are never reversed.'
          )}
          handleConfirm={async () => {
            if (!request) return
            const recovered = await recovery.refetch()
            if (recovered.isError) return
            if (!recovered.data) {
              forget(props.userId)
              draw.reset()
            }
            setDiscardOpen(false)
          }}
        />
        <Dialog
          open={verificationOpen}
          onOpenChange={(open) => {
            if (!draw.isPending) {
              setVerificationOpen(open)
              setToken('')
            }
          }}
          title={t('Security Check')}
          description={t('Please complete the security check to continue.')}
          footer={
            <Button
              disabled={!token || busy || !data?.drawable}
              onClick={() => startDraw(token)}
            >
              {t('Verify and draw')}
            </Button>
          }
        >
          {status?.turnstile_site_key && (
            <Turnstile
              key={challenge}
              siteKey={status.turnstile_site_key}
              onVerify={setToken}
              onExpire={() => setToken('')}
            />
          )}
        </Dialog>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
