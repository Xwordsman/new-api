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
import { ArrowDown, ArrowUpRight, Check, Clock3 } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Markdown } from '@/components/ui/markdown'
import { toIntlLocale } from '@/i18n/languages'
import { formatUSDAmount } from '@/lib/currency'
import { formatNumber } from '@/lib/format'

import { base, type EventData, type GroupOffer } from './api'
import { eventTime, foreground } from './format'
import { doubleImage } from './schema'

import './events.css'

function OfferBand(props: { groups: GroupOffer[]; preview?: boolean }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const multiplier = new Intl.NumberFormat(locale, { maximumFractionDigits: 8 })
  return (
    <section className='event-band'>
      <div className='event-wrap'>
        <div className='flex flex-wrap items-center justify-between gap-3'>
          <h2>{t('Group offers')}</h2>
          <a
            className='inline-flex items-center gap-1 text-sm font-medium'
            href={props.preview ? undefined : '/channel-monitor'}
          >
            {t('Channel monitor')} <ArrowUpRight className='size-4' />
          </a>
        </div>
        <div className='event-offers'>
          {props.groups.map((g) => {
            const next = g.next
            return (
              <div key={g.name} className='space-y-2'>
                <h3 className='font-bold'>
                  {g.name}{' '}
                  <span className='text-muted-foreground text-sm font-normal'>
                    {g.label}
                  </span>
                </h3>
                <div className='flex flex-wrap items-baseline gap-3'>
                  {g.ratio !== undefined && (
                    <strong className='text-2xl'>
                      {multiplier.format(g.ratio * g.factor)}×
                    </strong>
                  )}
                  {g.factor < 1 && (
                    <span className='event-ink font-semibold'>
                      {t('Save {{percent}}%', {
                        percent: formatNumber((1 - g.factor) * 100, locale),
                      })}
                    </span>
                  )}
                  {g.until > 0 && (
                    <span className='text-sm'>
                      {t('Until {{time}}', {
                        time: eventTime(g.until, locale),
                      })}
                    </span>
                  )}
                </div>
                {g.ratio === undefined && (
                  <p className='text-muted-foreground text-sm'>
                    {t('Sign in to see your multiplier')}
                  </p>
                )}
                {next && (
                  <p className='text-muted-foreground text-sm'>
                    {t('Next offer')} · {eventTime(next.starts_at, locale)}{' '}
                    {next.ends_at > 0 && `– ${eventTime(next.ends_at, locale)}`}{' '}
                    ·{' '}
                    {t('Save {{percent}}%', {
                      percent: formatNumber((1 - next.factor) * 100, locale),
                    })}
                  </p>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}

function Countdown(props: { until: number; now: number; receivedAt: number }) {
  const { t } = useTranslation()
  const [clock, setClock] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const seconds = Math.max(
    0,
    props.until -
      props.now -
      Math.floor(Math.max(0, clock - props.receivedAt) / 1000)
  )
  const time = [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
  return (
    <span
      role='timer'
      className='inline-flex items-center gap-1.5 font-semibold tabular-nums'
    >
      <Clock3 className='size-4' />
      {t('Time left')} {time}
    </span>
  )
}

export function EventView(props: {
  data: EventData
  receivedAt: number
  preview?: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { event, now, revision, groups, store_enabled } = props.data
  const [amount, setAmount] = useState(event.recommended)
  const [expired, setExpired] = useState(false)
  const recharge = useRef<HTMLElement>(null)
  const [failedImage, setFailedImage] = useState('')
  const image =
    event.image === doubleImage || event.image.startsWith('https://')
      ? event.image
      : ''
  const hasImage = image && image !== failedImage
  const ends = event.ends_at
  const receivedAt = props.receivedAt
  useEffect(() => {
    if (props.preview || ends <= now) return
    const remaining = receivedAt + (ends - now) * 1000 - Date.now()
    if (remaining > 2147483647) return
    const timer = window.setTimeout(
      () => setExpired(true),
      Math.max(0, remaining)
    )
    return () => window.clearTimeout(timer)
  }, [props.preview, ends, now, receivedAt])
  const ended = !props.preview && (expired || ends <= now)
  const tiers = event.tiers.filter(
    (tier, i, all) =>
      tier.amount > 0 &&
      tier.bonus >= 0 &&
      all.findIndex((t) => t.amount === tier.amount) === i
  )
  const selected = tiers.find((tier) => tier.amount === amount) ?? tiers[0]
  const maximum = Math.max(
    0,
    ...tiers.map((tier) => (tier.bonus / tier.amount) * 100)
  )
  const currency = { digitsLarge: 0, digitsSmall: 0, abbreviate: false, locale }
  const cta = event.cta || t('Buy a code')
  let disabledLabel = ended ? t('Event ended') : t('Store unavailable')
  if (props.preview) disabledLabel = cta
  const purchase =
    selected && store_enabled && !props.preview && !ended
      ? `${base}/buy/${event.slug}/${selected.amount}?revision=${revision}`
      : undefined
  const style = {
    '--event-color': event.color,
    '--event-label': foreground(event.color),
  } as CSSProperties
  return (
    <article className='moto-event' style={style}>
      <section className='event-hero event-band'>
        <div className='event-wrap'>
          {hasImage && (
            <img
              src={image}
              referrerPolicy='no-referrer'
              alt=''
              className='event-art'
              onError={() => setFailedImage(image)}
            />
          )}
          <div className='event-copy'>
            <h1>{event.title}</h1>
            {maximum > 0 && (
              <div className='event-ink flex flex-wrap items-baseline gap-3 font-bold'>
                <strong>{formatNumber(maximum, locale)}%</strong>
                <span>{t('Maximum bonus')}</span>
              </div>
            )}
            {event.subtitle && <p>{event.subtitle}</p>}
            <div className='text-muted-foreground text-sm'>
              {eventTime(event.starts_at, locale)} – {eventTime(ends, locale)} ·{' '}
              {t('Beijing time')}
            </div>
            <div className='mt-3 flex flex-wrap items-center gap-5 text-sm'>
              {ended ? (
                <strong>{t('Event ended')}</strong>
              ) : (
                <>
                  <Button
                    type='button'
                    className='event-action'
                    onClick={() =>
                      recharge.current?.scrollIntoView({ block: 'start' })
                    }
                  >
                    {t('View bonuses')} <ArrowDown />
                  </Button>
                  {event.countdown && (
                    <Countdown now={now} until={ends} receivedAt={receivedAt} />
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </section>
      {selected && (
        <section
          ref={recharge}
          className='event-wrap scroll-mt-[var(--app-header-height)]'
        >
          <h2>{t('Top-up bonuses')}</h2>
          <div
            className='event-tiers'
            role='group'
            aria-label={t('Top-up bonuses')}
          >
            {tiers.map((tier) => (
              <button
                key={tier.amount}
                type='button'
                aria-pressed={selected === tier}
                onClick={() => setAmount(tier.amount)}
              >
                {selected === tier && <Check size={15} aria-hidden />}
                <strong>¥{formatNumber(tier.amount, locale)}</strong>
                <span className='event-ink'>
                  + {formatUSDAmount(tier.bonus, currency)}
                </span>
                {tier.amount === event.recommended && (
                  <small>{t('Recommended')}</small>
                )}
              </button>
            ))}
          </div>
          <div className='mt-6 flex flex-wrap items-center justify-between gap-4'>
            <div
              className='flex flex-wrap items-baseline gap-2'
              aria-live='polite'
            >
              <span className='text-muted-foreground text-sm'>
                {t('Estimated credit')}
              </span>
              <strong className='text-2xl'>
                {formatUSDAmount(selected.amount + selected.bonus, currency)}
              </strong>
              <span className='event-ink ms-2 text-sm font-semibold'>
                {t('Bonus {{percent}}%', {
                  percent: formatNumber(
                    (selected.bonus / selected.amount) * 100,
                    locale
                  ),
                })}
              </span>
            </div>
            <div className='flex max-w-full flex-wrap items-center gap-3'>
              <Button
                variant='ghost'
                disabled={props.preview}
                render={<a href={props.preview ? undefined : '/wallet'} />}
              >
                {t('Redeem in wallet')}
              </Button>
              {purchase ? (
                <Button
                  className='event-action max-w-full'
                  render={
                    <a
                      href={purchase}
                      target='_blank'
                      rel='noopener noreferrer'
                    />
                  }
                >
                  {cta} <ArrowUpRight />
                </Button>
              ) : (
                <Button
                  type='button'
                  className='event-action max-w-full'
                  disabled
                >
                  {disabledLabel}
                </Button>
              )}
            </div>
          </div>
        </section>
      )}
      {!ended && groups.length > 0 && (
        <OfferBand groups={groups} preview={props.preview} />
      )}
      {(event.rules || event.faq) && (
        <section className='event-wrap event-notes'>
          {event.rules && (
            <div>
              <h2>{t('Event rules')}</h2>
              <Markdown>{event.rules}</Markdown>
            </div>
          )}
          {event.faq && (
            <div>
              <h2>{t('FAQ')}</h2>
              <Markdown>{event.faq}</Markdown>
            </div>
          )}
        </section>
      )}
    </article>
  )
}
