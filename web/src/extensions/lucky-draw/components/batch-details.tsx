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
import { ChevronRight, Zap } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatNumber } from '@/lib/format'

import type { HistoryRow } from '../types'

export function BatchRewards({
  record,
  animate = false,
}: {
  record: HistoryRow
  animate?: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const quota = (value: number) =>
    formatQuotaWithCurrency(value, { locale, abbreviate: false })
  const [revealed, setRevealed] = useState(animate ? 1 : record.draw_count)
  const complete = !animate || revealed >= record.draw_count
  useEffect(() => {
    if (complete) return
    const timer = window.setTimeout(() => setRevealed((n) => n + 1), 150)
    return () => window.clearTimeout(timer)
  }, [complete, revealed])
  return (
    <div className='space-y-3 text-sm tabular-nums'>
      <ol className='grid grid-cols-[repeat(auto-fit,minmax(4.25rem,1fr))] gap-2'>
        {record.items?.map((item, i) => {
          const position = i + 1
          const amount = quota(item.quota)
          const name = t(item.name)
          return (
            <li
              key={`${record.id}-${position}`}
              className='bg-muted/70 grid justify-items-center gap-1 rounded-lg px-1.5 py-2'
            >
              <span className='text-muted-foreground text-xs'>
                #{formatNumber(position, locale)}
              </span>
              {complete || position <= revealed ? (
                <span className='text-primary motion-safe:animate-in motion-safe:zoom-in-75 text-center font-semibold wrap-anywhere'>
                  {amount}
                  {name !== amount && (
                    <span className='text-muted-foreground block text-xs font-normal'>
                      {name}
                    </span>
                  )}
                </span>
              ) : (
                <span aria-hidden='true'>···</span>
              )}
            </li>
          )
        })}
      </ol>
      {complete ? (
        <div role='status' className='space-y-2'>
          <p className='text-muted-foreground flex items-center justify-between gap-2'>
            {t('Base rewards')}
            <span>{quota(record.quota_awarded - record.bonus_quota)}</span>
          </p>
          {record.bonus_quota > 0 && (
            <div className='flex items-center gap-2 rounded-lg bg-linear-to-r from-violet-600 to-pink-600 px-3 py-2 font-semibold text-white'>
              <Zap
                aria-hidden='true'
                className='motion-safe:animate-in motion-safe:zoom-in size-5 fill-current motion-safe:duration-500'
              />
              {t('Bonus hit')}
              <span className='ms-auto'>+{quota(record.bonus_quota)}</span>
            </div>
          )}
          <p className='pt-1 text-center font-semibold'>
            {t('Credited to your wallet: {{amount}}', {
              amount: quota(record.quota_awarded),
            })}
          </p>
        </div>
      ) : (
        <Button
          size='sm'
          variant='ghost'
          onClick={() => setRevealed(record.draw_count)}
        >
          {t('Skip animation')}
        </Button>
      )}
    </div>
  )
}

export function BatchDetails({ record }: { record: HistoryRow }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const label = t('{{draws}} draws', {
    draws: formatNumber(record.draw_count, locale),
  })
  return (
    <Dialog
      title={`${label} · #${record.id}`}
      contentClassName='sm:max-w-md'
      trigger={
        <Button
          variant='link'
          className='h-auto max-w-full flex-wrap justify-start gap-1 p-0 text-left whitespace-normal'
        >
          {label}
          {record.bonus_quota > 0 && (
            <Zap
              className='size-3.5 fill-current text-pink-600 dark:text-pink-400'
              aria-label={t('Bonus hit')}
            />
          )}
          <ChevronRight aria-hidden='true' className='size-3.5' />
        </Button>
      }
    >
      <BatchRewards record={record} />
    </Dialog>
  )
}
