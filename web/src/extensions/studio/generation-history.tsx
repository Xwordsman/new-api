import { useQuery } from '@tanstack/react-query'
import type { LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'

import { studio, studioKey, type Kind, type Source, type Work } from './api'
import { StudioResult } from './components'

export function StudioGenerationHistory({
  active,
  source,
  kind,
  currentId,
  pending,
  emptyMessage,
  emptyDescription,
  emptyIcon,
  hideHeading = false,
  renderWork,
  children,
}: {
  active: boolean
  source: Source
  kind: Kind
  currentId?: Work['id']
  pending: boolean
  emptyMessage?: string
  emptyDescription?: string
  emptyIcon?: LucideIcon
  hideHeading?: boolean
  renderWork?: (work: Work) => ReactNode
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const [page, setPage] = useState(0)
  const works = useQuery({
    queryKey: [...studioKey, 'works', source, kind, page],
    queryFn: ({ signal }) => studio.works({ page, source, kind }, signal),
    enabled: active,
    retry: false,
    meta: { errorToast: false },
  })
  const entries = works.data?.items?.filter(({ id }) => id !== currentId) ?? []
  const customHistory = Boolean(renderWork)
  return (
    <section
      className='studio-generation-history'
      data-custom-history={customHistory || undefined}
      aria-label={t('Generation history')}
    >
      {!hideHeading && <h4>{t('Generation history')}</h4>}
      {!customHistory && children}
      {works.isLoading && <EmptyState title={t('Loading…')} />}
      {works.isError && (
        <EmptyState
          title={t('Could not load works')}
          action={
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() => void works.refetch()}
            >
              {t('Retry')}
            </Button>
          }
        />
      )}
      {!customHistory &&
        works.isSuccess &&
        !entries.length &&
        !currentId &&
        !pending && (
          <EmptyState
            className='studio-empty'
            title={emptyMessage ?? t('No works found')}
            description={emptyDescription}
            icon={emptyIcon}
          />
        )}
      {customHistory &&
        works.isSuccess &&
        !works.data.more &&
        (entries.length > 0 || currentId) && (
          <p className='studio-image-history-end'>{t('No earlier records')}</p>
        )}
      {(customHistory ? [...entries].reverse() : entries).map((work) => (
        <article key={work.id} className='studio-generation-result'>
          {renderWork ? renderWork(work) : <StudioResult work={work} />}
        </article>
      ))}
      {customHistory && page === 0 && children}
      {(page > 0 || works.data?.more) && (
        <div className='flex justify-center gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={!page || works.isFetching}
            onClick={() => setPage(page - 1)}
          >
            {t('Previous')}
          </Button>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={!works.data?.more || works.isFetching}
            onClick={() => setPage(page + 1)}
          >
            {t('Next')}
          </Button>
        </div>
      )}
    </section>
  )
}
