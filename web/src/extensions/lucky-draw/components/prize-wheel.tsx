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
  Award,
  Cherry,
  Coins,
  Crown,
  Diamond,
  Gem,
  Gift,
  Sparkle,
  Star,
  Trophy,
  Zap,
} from 'lucide-react'
import { animate } from 'motion/react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useMediaQuery } from '@/hooks/use-media-query'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatNumber } from '@/lib/format'

import type { DrawOption, DrawResult, PublicPrize } from '../types'
import { BatchDetails, BatchRewards } from './batch-details'

const prizeIcons = [Coins, Gift, Star, Gem, Trophy, Award, Cherry, Diamond]

// Equal sectors keep labels readable. Only the server's saved result chooses
// the destination; sector size deliberately does not imply probability.
export function PrizeWheel(props: {
  prizes: PublicPrize[]
  result?: DrawResult
  animate: boolean
  disabled: boolean
  pending: boolean
  options: DrawOption[]
  chances: number
  pendingCount?: number
  onDraw: (count: number) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const wheelFace = useRef<HTMLDivElement>(null)
  const previousAngle = useRef(0)
  const [finishedId, setFinishedId] = useState<number>()
  const [skippedId, setSkippedId] = useState<number>()
  const [closedId, setClosedId] = useState<number>()
  const record = props.result?.record
  const repeat = props.options.find(
    (option) => option.count === record?.draw_count
  )
  const prizes = props.result?.prizes ?? props.prizes
  const sector = 360 / Math.max(1, prizes.length)
  const index = prizes.findIndex((prize) => prize.id === record?.prize_id)
  // Turning motion back on must not replay an already revealed result.
  if (reduced && record && finishedId !== record.id) {
    setFinishedId(record.id)
  }
  const spinning =
    !!record &&
    index >= 0 &&
    props.animate &&
    !reduced &&
    finishedId !== record.id
  const destination = index >= 0 ? -index * sector : 0

  useLayoutEffect(() => {
    const face = wheelFace.current
    if (!record || !face) return
    // One angle keeps the sectors and their upright labels in sync on skip.
    const rotate = (angle: number) => {
      face.style.setProperty('--draw-angle', `${angle}deg`)
    }
    if (!spinning) {
      rotate(destination)
      previousAngle.current = destination
      return
    }
    const spin = animate(previousAngle.current, destination + 5 * 360, {
      duration: 3.8,
      ease: [0.18, 0.65, 0.14, 1],
      onUpdate: rotate,
      onComplete: () => setFinishedId(record.id),
    })
    return () => spin.stop()
  }, [record, spinning, destination])

  const topPrize = Math.max(...prizes.map((prize) => prize.quota))
  const reward =
    record &&
    formatQuotaWithCurrency(record.quota_awarded, { locale, abbreviate: false })
  const sectors = prizes.map((_, i) => {
    let color = i % 2 ? 'var(--draw-tint)' : 'var(--card)'
    if (prizes.length % 2 && i === prizes.length - 1) {
      color = 'var(--draw-last-tint)'
    }
    return `${color} ${i * sector}deg ${(i + 1) * sector}deg`
  })
  return (
    <div className='relative flex w-full flex-col items-center gap-5 text-center'>
      <div className='draw-wheel relative aspect-square w-full max-w-[380px] rounded-full'>
        <div aria-hidden='true'>
          <Sparkle className='text-chart-3 absolute top-[12%] -left-[6%] size-[5%] fill-current' />
          <Sparkle className='text-chart-1 absolute top-[4%] right-[3%] size-[3%] fill-current' />
          <Sparkle className='text-chart-3 absolute -right-[4%] bottom-[10%] size-[6%] fill-current' />
          <Sparkle className='text-chart-1 absolute bottom-[3%] left-[4%] size-[3%] fill-current' />
          {Array.from({ length: 24 }, (_, i) => (
            <span
              key={i}
              className='draw-wheel-light absolute rounded-full bg-white'
              style={{ rotate: `${i * 15}deg` }}
            />
          ))}
          <div
            ref={wheelFace}
            className='draw-wheel-face absolute inset-[6%] rounded-full'
            style={{
              backgroundImage: `conic-gradient(from ${
                -sector / 2
              }deg, ${sectors.join(',')})`,
            }}
          >
            {prizes.map((prize, i) => {
              const angle = (i * sector * Math.PI) / 180
              const Icon =
                prize.quota === topPrize
                  ? Crown
                  : prizeIcons[i % prizeIcons.length]
              const name = t(prize.name)
              return (
                <div
                  key={prize.id}
                  className='draw-wheel-prize absolute grid -translate-x-1/2 -translate-y-1/2 justify-items-center'
                  style={{
                    left: `${50 + 33 * Math.sin(angle)}%`,
                    top: `${50 - 33 * Math.cos(angle)}%`,
                  }}
                >
                  <Icon
                    className='text-chart-1 fill-chart-1/15 size-[6.2cqw]'
                    strokeWidth={1.9}
                  />
                  <span
                    className='w-full truncate'
                    title={name}
                    data-long={name.length > 3}
                  >
                    {name}
                  </span>
                </div>
              )
            })}
          </div>
          <span className='draw-wheel-pointer absolute z-10' />
        </div>
        <Button
          className='draw-wheel-button absolute top-1/2 left-1/2 size-[30%] -translate-x-1/2 -translate-y-1/2 flex-col rounded-full p-1 whitespace-normal text-white disabled:opacity-100'
          disabled={props.disabled || spinning || (props.pendingCount ?? 1) > 1}
          onClick={() => props.onDraw(1)}
        >
          <Gift aria-hidden='true' className='size-[6.5cqw]' />
          {props.pending || spinning ? t('Drawing...') : t('Draw now')}
        </Button>
      </div>
      {props.options.length > 0 && (
        <div className='mt-3 grid w-full max-w-[420px] auto-cols-fr grid-flow-col gap-2'>
          {props.options.map((option) => {
            const label = t('{{draws}} draws', {
              draws: formatNumber(option.count, locale),
            })
            const missing = option.count - props.chances
            const reason =
              missing > 0
                ? t('Chances needed: {{missing}}', {
                    missing: formatNumber(missing, locale),
                  })
                : option.reason && t(option.reason)
            const bonus =
              option.bonus_quota > 0
                ? t('Chance for +{{amount}}', {
                    amount: formatQuotaWithCurrency(option.bonus_quota, {
                      locale,
                      abbreviate: false,
                    }),
                  })
                : undefined
            const detail = option.bonus_limited ? t('Base only') : bonus
            const blocked =
              props.disabled ||
              spinning ||
              !!reason ||
              (!!props.pendingCount && props.pendingCount !== option.count)
            const button = (
              <Button
                className='draw-batch relative h-auto min-h-14 w-full min-w-0 flex-col gap-0.5 overflow-hidden rounded-xl px-1 py-2 font-semibold wrap-anywhere whitespace-normal shadow-sm hover:brightness-110 disabled:opacity-65'
                data-count={option.count}
                disabled={blocked}
                aria-label={label}
                aria-description={reason || detail}
                onClick={() => props.onDraw(option.count)}
              >
                {label}
                {(detail || missing > 0) && (
                  <span className='flex items-center justify-center gap-0.5 text-xs font-medium'>
                    {bonus && missing <= 0 && (
                      <Zap aria-hidden='true' className='size-3 fill-current' />
                    )}
                    {missing > 0 ? reason : detail}
                  </span>
                )}
              </Button>
            )
            return reason ? (
              <Tooltip key={option.count}>
                <TooltipTrigger
                  render={
                    <span
                      tabIndex={0}
                      aria-label={label}
                      aria-description={reason}
                      className='min-w-0'
                    />
                  }
                >
                  {button}
                </TooltipTrigger>
                <TooltipContent>{reason}</TooltipContent>
              </Tooltip>
            ) : (
              <div key={option.count} className='min-w-0'>
                {button}
              </div>
            )
          })}
        </div>
      )}
      {props.options.some(
        (option) =>
          option.bonus_limited &&
          !option.reason &&
          props.chances >= option.count
      ) && (
        <p className='text-muted-foreground text-xs'>
          {t(
            'Bonus limit reached for the marked draws. Base prizes are still available.'
          )}
        </p>
      )}
      {spinning && (
        <Button
          size='sm'
          variant='ghost'
          onClick={() => {
            setSkippedId(record.id)
            setFinishedId(record.id)
          }}
        >
          {t('Skip animation')}
        </Button>
      )}
      {record && !spinning && record.draw_count > 1 && (
        <>
          <div className='flex flex-wrap items-center justify-center gap-2 text-sm'>
            <BatchDetails record={record} />
            <span>
              {t('Credited to your wallet: {{amount}}', { amount: reward })}
            </span>
          </div>
          <Dialog
            key={record.id}
            open={props.animate && closedId !== record.id}
            onOpenChange={(open) => {
              if (!open) setClosedId(record.id)
            }}
            title={t('{{draws}} draws', {
              draws: formatNumber(record.draw_count, locale),
            })}
            contentClassName='sm:max-w-md'
            footer={
              repeat &&
              !repeat.reason &&
              props.chances >= repeat.count && (
                <Button
                  disabled={props.disabled}
                  onClick={() => {
                    setClosedId(record.id)
                    props.onDraw(repeat.count)
                  }}
                >
                  {t('Draw {{draws}} again', {
                    draws: formatNumber(repeat.count, locale),
                  })}
                  {repeat.bonus_limited && <> · {t('Base only')}</>}
                </Button>
              )
            }
          >
            <BatchRewards
              record={record}
              animate={!reduced && skippedId !== record.id}
            />
          </Dialog>
        </>
      )}
      {record && !spinning && !(record.draw_count > 1) && (
        <div
          role='status'
          className='text-accent-foreground bg-card/80 flex max-w-full flex-wrap items-center justify-center gap-x-2 rounded-xl px-4 py-2 text-sm shadow-xs'
        >
          <Sparkle aria-hidden='true' className='size-4 fill-current' />
          {t(record.prize_name) !== reward && (
            <span className='font-semibold wrap-anywhere'>
              {t(record.prize_name)}
            </span>
          )}
          <span>
            {record.quota_awarded > 0
              ? t('Credited to your wallet: {{amount}}', { amount: reward })
              : t('Better luck next time')}
          </span>
        </div>
      )}
    </div>
  )
}
