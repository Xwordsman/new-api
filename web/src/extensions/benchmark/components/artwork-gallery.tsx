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
import { useQuery } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  Pagination,
  PaginationContent,
  PaginationItem,
} from '@/components/ui/pagination'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatTimestamp } from '@/lib/format'

import { getBenchmarkArtworks } from '../api'
import type { RunSelection } from '../types'
import { SavedArtwork } from './artwork-preview'

export function ArtworkGallery(props: {
  group: string
  paused: boolean
  automatic: boolean
  onOpen: (selection: RunSelection) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [open, setOpen] = useState(true)
  const [page, setPage] = useState(1)
  const query = useQuery({
    queryKey: ['benchmark', 'artworks', props.group, page],
    queryFn: () => getBenchmarkArtworks(page, props.group),
    enabled: open,
    refetchInterval: open && props.automatic ? 15000 : false,
  })
  const data = query.data
  const pages = Math.max(
    1,
    Math.ceil((data?.total ?? 0) / (data?.page_size || 18))
  )
  if (data && page > pages) setPage(pages)
  return (
    <section
      className='benchmark-frame p-3'
      aria-label={t('SVG artwork gallery')}
    >
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger className='group bg-muted/60 hover:bg-muted focus-visible:outline-ring flex w-full items-center gap-3 rounded-lg border px-2.5 py-1.5 text-left text-[13px] font-semibold'>
          {t('View past artworks')}
          <ChevronDown
            aria-hidden
            className='ml-auto size-4 transition-transform group-data-[panel-open]:rotate-180'
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          {query.isPending && <LoadingState />}
          {query.isError && <ErrorState onRetry={() => void query.refetch()} />}
          {data?.items.length === 0 && (
            <EmptyState
              title={t('No SVG artwork yet')}
              description={t('Completed SVG checks will appear here.')}
            />
          )}
          {data && (
            <>
              <div className='benchmark-gallery-grid'>
                {data.items.map((item) => (
                  <article key={item.id} className='min-w-0'>
                    <div className='benchmark-thumb'>
                      <SavedArtwork
                        id={item.id}
                        paused={props.paused}
                        label={item.prompt_name}
                        onOpen={() =>
                          props.onOpen({
                            id: item.id,
                            artworkIds: data.items.map((artwork) => artwork.id),
                          })
                        }
                      />
                    </div>
                    <div className='benchmark-art-caption'>
                      <div>
                        <strong title={item.prompt_name}>
                          {item.prompt_name || t('SVG drawing')}
                        </strong>
                        <span className='shrink-0 font-mono'>
                          {formatNumber(item.latency_ms / 1000, locale)}s
                        </span>
                      </div>
                      <div>
                        <time
                          className='shrink-0 tabular-nums'
                          dateTime={new Date(
                            item.created_at * 1000
                          ).toISOString()}
                        >
                          {formatTimestamp(item.created_at)
                            .slice(5, 16)
                            .replace('-', '/')}
                        </time>
                        <span
                          className='truncate font-mono text-[11px]'
                          title={`${item.group} · ${item.model}`}
                        >
                          {item.model}
                        </span>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
              {data.total > 0 && (
                <Pagination className='mt-4' aria-label={t('Artwork pages')}>
                  <PaginationContent>
                    <PaginationItem className='text-muted-foreground mr-2 text-xs'>
                      {t('{{count}} artworks', { count: data.total })}
                    </PaginationItem>
                    <PaginationItem>
                      <Button
                        variant='outline'
                        size='sm'
                        disabled={page <= 1 || query.isFetching}
                        onClick={() => setPage(page - 1)}
                      >
                        {t('Previous')}
                      </Button>
                    </PaginationItem>
                    <PaginationItem className='px-3 text-xs tabular-nums'>
                      {formatNumber(page, locale)} /{' '}
                      {formatNumber(pages, locale)}
                    </PaginationItem>
                    <PaginationItem>
                      <Button
                        variant='outline'
                        size='sm'
                        disabled={page >= pages || query.isFetching}
                        onClick={() => setPage(page + 1)}
                      >
                        {t('Next')}
                      </Button>
                    </PaginationItem>
                  </PaginationContent>
                </Pagination>
              )}
            </>
          )}
        </CollapsibleContent>
      </Collapsible>
    </section>
  )
}
