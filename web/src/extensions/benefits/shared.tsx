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
import { ExternalLink, MessagesSquare } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'

import type { Settings } from './api'

export function Community({ settings }: { settings: Settings }) {
  const { t } = useTranslation()
  const { qqName, qqLink, qqNumber, qr } = settings
  const valid =
    /^https:\/\/[\w.-]+\.qq\.com(?:\/[^\s]*)?$/i.test(qqLink) &&
    qqLink.length <= 512
  const alt = t('Scan with QQ to join')
  return (
    <section className='benefit-community bg-card text-card-foreground flex flex-wrap items-center justify-between gap-5 rounded-2xl border p-5 sm:p-7'>
      <div className='min-w-0 space-y-3'>
        <h2 className='flex items-center gap-2 text-lg font-semibold wrap-anywhere'>
          <MessagesSquare className='size-5 shrink-0 text-indigo-500' />
          {qqName}
        </h2>
        <p className='text-muted-foreground text-sm'>
          {t('Join for news, model tips and API support.')}
        </p>
        <div className='flex flex-wrap items-center gap-2'>
          {valid && (
            <Button
              render={
                <a href={qqLink} target='_blank' rel='noopener noreferrer' />
              }
            >
              {t('Join QQ group')}
              <ExternalLink />
            </Button>
          )}
          {qqNumber && (
            <CopyButton size='default' variant='outline' value={qqNumber}>
              {t('QQ group number')} · {qqNumber}
            </CopyButton>
          )}
        </div>
      </div>
      <figure className='text-muted-foreground mx-auto grid justify-items-center gap-1 text-xs sm:mx-0'>
        {qr ? (
          <img
            className='size-32 rounded-lg bg-white object-contain p-1'
            width={128}
            height={128}
            src={qr}
            alt={alt}
          />
        ) : (
          valid && (
            <QRCodeSVG value={qqLink} size={128} marginSize={4} title={alt} />
          )
        )}
        <figcaption>
          {valid || qr ? alt : t('Enter a valid QQ link')}
        </figcaption>
      </figure>
    </section>
  )
}
