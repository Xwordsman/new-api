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
import { ArrowUpRight, ChevronDown, Store } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  WebPreview,
  WebPreviewBody,
  WebPreviewNavigation,
} from '@/components/ai-elements/web-preview'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { IconBadge } from '@/components/ui/icon-badge'
import { cn } from '@/lib/utils'

import type { RedemptionStore } from '../types'

export function RedemptionStoreCards(props: { stores: RedemptionStore[] }) {
  const { t } = useTranslation()
  const multiple = props.stores.length > 1
  const instructions = props.stores.some((store) => store.embed_in_wallet)
    ? t(
        'After payment, copy the code and paste it below to top up your wallet.'
      )
    : t(
        'After paying on the third-party site, copy your code and paste it below to top up your wallet.'
      )

  return (
    <section
      aria-label={t('Redemption stores')}
      className={cn('grid grid-cols-1 gap-3', multiple && '@2xl:grid-cols-2')}
    >
      {multiple && (
        <div className='col-span-full'>
          <h3 className='text-base font-semibold'>{t('Buy a code')}</h3>
          <p className='text-muted-foreground mt-1 text-sm'>{instructions}</p>
        </div>
      )}
      {props.stores.map((store) => (
        <StoreCard
          key={`${store.id}:${store.url}:${Boolean(store.embed_in_wallet)}`}
          store={store}
          instructions={multiple ? undefined : instructions}
        />
      ))}
    </section>
  )
}

function StoreCard(props: { store: RedemptionStore; instructions?: string }) {
  const { t } = useTranslation()
  const { store } = props
  const [panel, setPanel] = useState<'idle' | 'open' | 'collapsed'>('idle')
  const expanded = panel === 'open'
  const url = new URL(store.url)
  // The payment frame needs scripts and its own origin, so it must be cross-origin.
  const embed =
    store.embed_in_wallet &&
    url.protocol === 'https:' &&
    url.origin !== window.location.origin &&
    url.href.startsWith(`${url.origin}/`)
  const purchaseClass =
    'shadow-primary/20 h-11 w-full gap-2 px-6 text-base font-semibold shadow-md @lg/store:w-auto'
  const externalLink = (
    <a href={store.url} target='_blank' rel='noopener noreferrer' />
  )
  const action = expanded ? t('Collapse') : t('Buy now')

  return (
    <Collapsible
      open={expanded}
      onOpenChange={(open) => setPanel(open ? 'open' : 'collapsed')}
      render={<Card data-card-hover='false' data-console-surface='false' />}
      className='from-primary/10 via-primary/5 to-info/5 ring-primary/20 @container/store min-w-0 gap-0 bg-linear-to-r py-0 data-open:col-span-full'
    >
      <CardContent className='flex flex-1 flex-col gap-4 p-4 @lg/store:flex-row @lg/store:items-center @lg/store:gap-6 @lg/store:p-6'>
        <div className='flex min-w-0 flex-1 items-start gap-3 @lg/store:items-center @lg/store:gap-4'>
          <IconBadge
            tone='primary'
            size='lg'
            className='bg-card shadow-primary/10 ring-primary/10 shadow-sm ring-1 @lg/store:size-12 @lg/store:[&>svg]:size-6'
          >
            <Store />
          </IconBadge>
          <div className='min-w-0 space-y-1'>
            <h3 className='text-base font-semibold wrap-anywhere @lg/store:text-lg'>
              {store.name}
            </h3>
            {store.description && (
              <p className='text-foreground/80 text-sm wrap-anywhere'>
                {store.description}
              </p>
            )}
            {props.instructions && (
              <p className='text-foreground/75 text-sm'>{props.instructions}</p>
            )}
          </div>
        </div>
        <div className='border-primary/25 border-t border-dashed pt-4 @lg/store:border-t-0 @lg/store:border-l @lg/store:py-1 @lg/store:pl-6'>
          {embed ? (
            <CollapsibleTrigger
              render={
                <Button type='button' size='lg' className={purchaseClass} />
              }
              aria-label={`${action} · ${store.name}`}
            >
              {action}
              <ChevronDown
                aria-hidden='true'
                className={cn('size-5', expanded && 'rotate-180')}
              />
            </CollapsibleTrigger>
          ) : (
            <Button
              role='link'
              size='lg'
              aria-label={`${t('Buy now')} · ${store.name}`}
              className={purchaseClass}
              render={externalLink}
            >
              {t('Buy now')}
              <ArrowUpRight aria-hidden='true' className='size-5' />
            </Button>
          )}
        </div>
      </CardContent>
      {embed && (
        <CollapsibleContent keepMounted={panel !== 'idle'}>
          <WebPreview className='h-auto overflow-hidden rounded-none border-x-0 border-b-0'>
            <WebPreviewNavigation className='flex-wrap justify-between px-3'>
              <span
                className='text-muted-foreground min-w-0 truncate text-xs'
                dir='ltr'
              >
                {url.host}
              </span>
              <Button
                role='link'
                variant='outline'
                size='sm'
                className='ms-auto'
                render={externalLink}
              >
                {t('Open in new tab')}
                <ArrowUpRight aria-hidden='true' />
              </Button>
            </WebPreviewNavigation>
            <WebPreviewBody
              src={store.url}
              title={store.name}
              className='block h-[clamp(20rem,65dvh,48rem)] bg-white'
              referrerPolicy='no-referrer'
              sandbox='allow-forms allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox'
              allow='clipboard-write'
            />
          </WebPreview>
        </CollapsibleContent>
      )}
    </Collapsible>
  )
}
