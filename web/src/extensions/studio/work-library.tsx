import { useQuery } from '@tanstack/react-query'
import { Images, Search, Sparkles, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'

import { studio, studioKey, type Work } from './api'
import { StudioResult } from './components'
import { DeleteWorkDialog } from './delete-work-dialog'
import { StudioHeading } from './gallery'
import { useStudioWork } from './hooks'
import { StudioQueueBadge } from './studio-queue-badge'
import { StudioWorkMedia, type StillImageActions } from './work-media'

const workSources = [
  ['', 'All'],
  ['image', 'Image generation'],
  ['video', 'Videos'],
  ['cover', 'Cover'],
  ['note', 'Notes'],
  ['canvas', 'Canvas'],
] as const

export function WorkLibrary({
  navigation,
  remix,
  openImage,
  imageActions,
}: {
  navigation: ReactNode
  remix: (work: Work) => void
  openImage: () => void
  imageActions: StillImageActions
}) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [source, setSource] = useState('')
  const [page, setPage] = useState(0)
  const [deleting, setDeleting] = useState<Work>()
  const searchTerm = search.trim()
  const works = useQuery({
    queryKey: [...studioKey, 'works', page, source, searchTerm],
    queryFn: ({ signal }) =>
      studio.works({ page, source, search: searchTerm }, signal),
  })
  const items = works.data?.items ?? []
  const filtered = Boolean(source || searchTerm || page)
  return (
    <section className='studio-library'>
      <StudioHeading
        title={t('Studio library')}
        description={t('All your generated images and videos are here')}
        leading={
          <div className='studio-compact-bar studio-library-navigation'>
            {navigation}
          </div>
        }
        showAccount
      >
        <StudioQueueBadge />
      </StudioHeading>
      <div className='studio-library-toolbar'>
        <InputGroup className='studio-resource-search'>
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setPage(0)
            }}
            maxLength={256}
            aria-label={t('Search by prompt')}
            placeholder={t('Search by prompt')}
          />
        </InputGroup>
        <RadioGroup
          className='studio-segmented studio-library-sources'
          aria-label={t('Source')}
          value={source}
          onValueChange={(value: string) => {
            setSource(value)
            setPage(0)
          }}
        >
          {workSources.map(([value, label]) => (
            <RadioGroupItem
              key={value}
              value={value}
              nativeButton
              render={<button type='button' />}
            >
              {t(label)}
            </RadioGroupItem>
          ))}
        </RadioGroup>
      </div>
      {works.isPending && (
        <EmptyState className='studio-library-empty' title={t('Loading…')} />
      )}
      {works.isError && (
        <EmptyState
          className='studio-library-empty'
          title={t('Could not load works')}
          action={
            <Button onClick={() => void works.refetch()}>{t('Retry')}</Button>
          }
        />
      )}
      {works.isSuccess && items.length === 0 && (
        <EmptyState
          icon={filtered ? Images : Sparkles}
          title={filtered ? t('No matching works') : t('Your library is empty')}
          description={
            filtered
              ? undefined
              : t(
                  'Your generated images and videos are saved here automatically.'
                )
          }
          className='studio-library-empty'
          action={
            !filtered && (
              <Button
                className='studio-primary studio-library-first-image'
                onClick={openImage}
              >
                <Sparkles /> {t('Generate your first image')}
              </Button>
            )
          }
        />
      )}
      <div className='studio-library-grid'>
        {items.map((work) => (
          <WorkLibraryEntry
            key={work.id}
            work={work}
            imageActions={imageActions}
            onRemix={remix}
            onDelete={setDeleting}
          />
        ))}
      </div>
      {(page > 0 || works.data?.more) && (
        <div className='mt-4 flex justify-center gap-2'>
          <Button
            variant='outline'
            disabled={page === 0}
            onClick={() => setPage((value) => value - 1)}
          >
            {t('Previous')}
          </Button>
          <Button
            variant='outline'
            disabled={!works.data?.more}
            onClick={() => setPage((value) => value + 1)}
          >
            {t('Next')}
          </Button>
        </div>
      )}
      <DeleteWorkDialog
        work={deleting}
        onClose={() => setDeleting(undefined)}
        onDelete={(id) => {
          if (page > 0 && items.length === 1 && items[0].id === id) {
            setPage(page - 1)
          }
        }}
      />
    </section>
  )
}

function WorkLibraryEntry({
  work,
  imageActions,
  onRemix,
  onDelete,
}: {
  work: Work
  imageActions: StillImageActions
  onRemix: (work: Work) => void
  onDelete: (work: Work) => void
}) {
  const { t } = useTranslation()
  const live =
    work.status === 'running' ||
    work.status === 'queued' ||
    work.status === 'archiving'
  const current = useStudioWork(live ? work.id : '', live ? work : undefined)
  const result = current.data ?? work
  const pending =
    result.status === 'running' ||
    result.status === 'queued' ||
    result.status === 'archiving'
  if (result.media?.length) {
    return result.media.map((media) => (
      <StudioWorkMedia
        key={media.id}
        work={result}
        media={media}
        library
        imageActions={imageActions}
        onRemix={() => onRemix(result)}
        onDelete={() => onDelete(result)}
      />
    ))
  }
  return (
    <article className='studio-library-other bg-card space-y-3 rounded-2xl border p-4'>
      <p title={result.prompt} className='line-clamp-2 text-sm font-medium'>
        {result.prompt}
      </p>
      <StudioResult work={result} />
      <div className='flex items-center justify-between gap-2'>
        <Button size='sm' variant='outline' onClick={() => onRemix(result)}>
          {t('Remix')}
        </Button>
        <Button
          variant='ghost'
          size='icon-sm'
          aria-label={t('Delete work')}
          disabled={pending}
          onClick={() => onDelete(result)}
        >
          <Trash2 />
        </Button>
      </div>
    </article>
  )
}
