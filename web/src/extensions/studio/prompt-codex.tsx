import {
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Flame,
  Layers,
  Plus,
  RotateCcw,
  Star,
  WandSparkles,
  X,
} from 'lucide-react'
import { useDeferredValue, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import { CodexIcon, EntryImage } from './codex-art'
import {
  codexSearchTerms,
  entries,
  entryById,
  loadSaved,
  matchesCodexEntry,
  storageKey,
  version,
  volumes,
  volumeById,
  zones,
  type CodexEntry,
  type Saved,
} from './codex-data'
import { StudioHeading } from './gallery'
import { ResourceSearch } from './resource-search'
import { StudioQueueBadge } from './studio-queue-badge'

const batch = 36

function CodexCopy({
  value,
  children,
  className,
  label,
  variant = 'ghost',
}: {
  value: string
  children: React.ReactNode
  className?: string
  label: string
  variant?: 'ghost' | 'outline'
}) {
  const { t } = useTranslation()
  return (
    <CopyButton
      value={value}
      className={className}
      size='sm'
      variant={variant}
      aria-label={label}
      onCopy={(success) => {
        if (success) {
          toast.success(t('Copied to clipboard'), {
            position: 'top-center',
            className: 'studio-copy-toast',
          })
        } else {
          toast.error(t('Copy failed'))
        }
      }}
    >
      {children}
    </CopyButton>
  )
}

function BasketButton({
  entry,
  added,
  toggle,
}: {
  entry: CodexEntry
  added: boolean
  toggle: (id: string) => void
}) {
  const { t } = useTranslation()
  return (
    <Button
      size='sm'
      variant='outline'
      className='studio-codex-add'
      aria-pressed={added}
      onClick={() => toggle(entry.id)}
    >
      {added ? <Check /> : <Plus />}{' '}
      {added ? t('Added to prompt basket') : t('Add to prompt basket')}
    </Button>
  )
}

function EntryDetail({
  entry,
  added,
  toggle,
  close,
}: {
  entry: CodexEntry
  added: boolean
  toggle: (id: string) => void
  close: () => void
}) {
  const { t } = useTranslation()
  const [image, setImage] = useState(0)
  const volume = volumeById.get(entry.volume)
  const chapter = volume?.categories.find(({ id }) => id === entry.category)
  const total = entry.images.length
  function step(offset: number) {
    setImage((current) => (current + offset + total) % total)
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
      title={entry.name}
      contentClassName='studio-prompt-dialog studio-resource-dialog sm:max-w-[860px]'
    >
      <div
        className='studio-resource-detail'
        onKeyDown={(event) => {
          if (
            total < 2 ||
            (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
          ) {
            return
          }
          event.preventDefault()
          step(event.key === 'ArrowLeft' ? -1 : 1)
        }}
      >
        <div>
          <div className='studio-codex-detail-art'>
            <EntryImage entry={entry} index={image} />
            {total > 1 && (
              <div className='studio-codex-gallery-arrows'>
                <Button
                  size='icon-sm'
                  variant='secondary'
                  aria-label={t('Previous')}
                  onClick={() => step(-1)}
                >
                  <ChevronLeft />
                </Button>
                <Button
                  size='icon-sm'
                  variant='secondary'
                  aria-label={t('Next')}
                  onClick={() => step(1)}
                >
                  <ChevronRight />
                </Button>
              </div>
            )}
          </div>
          {total > 1 && (
            <div className='studio-codex-thumbs'>
              {entry.images.map((source, index) => (
                <Button
                  key={source}
                  size='icon'
                  variant='outline'
                  aria-pressed={image === index}
                  aria-label={t('Preview image {{number}}', {
                    number: index + 1,
                  })}
                  onClick={() => setImage(index)}
                >
                  <img src={`/studio/codex/${source}`} alt='' loading='lazy' />
                </Button>
              ))}
            </div>
          )}
        </div>
        <div className='studio-resource-detail-info'>
          <p className='text-muted-foreground'>
            {volume?.no} {volume?.title} · {chapter?.label}
          </p>
          <p>{entry.desc}</p>
          <pre className='studio-codex-tag-text' lang='en'>
            {entry.tag}
          </pre>
          <div className='flex flex-wrap gap-2'>
            <CodexCopy
              value={entry.tag}
              label={t('Copy prompt')}
              variant='outline'
            >
              {t('Copy prompt')}
            </CodexCopy>
            <BasketButton entry={entry} toggle={toggle} added={added} />
          </div>
        </div>
      </div>
    </Dialog>
  )
}

export default function PromptCodex({
  active,
  onUse,
}: {
  active: boolean
  onUse: (terms: string[]) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const number = (value: number) => formatNumber(value, locale)
  const [saved, setSaved] = useState(loadSaved)
  const [selection, setSelection] = useState({
    zone: '',
    volume: '',
    chapter: '',
  })
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search)
  const [scope, setScope] = useState<'all' | 'volume'>('all')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [manageHidden, setManageHidden] = useState(false)
  const [detail, setDetail] = useState<CodexEntry>()
  const hidden = new Set(saved.hidden)
  const favorites = new Set(saved.favorites)
  const basket = new Set(saved.basket)
  const hiddenEntries = entries.filter(({ id }) => hidden.has(id))
  const available = entries.filter(({ id }) => !hidden.has(id))
  const basketEntries = saved.basket.flatMap((id) => entryById.get(id) ?? [])
  const basketTerms = [
    ...new Map(
      basketEntries.map(({ tag }) => [tag.trim().toLowerCase(), tag.trim()])
    ).values(),
  ]
  const terms = codexSearchTerms(deferredSearch)
  const globalSearch = scope === 'all' && terms.length > 0
  const zone = globalSearch
    ? undefined
    : zones.find(({ id }) => id === selection.zone)
  const volume = globalSearch ? undefined : volumeById.get(selection.volume)
  const chapter = volume ? selection.chapter : ''
  const matches = available.filter((entry) => {
    const book = volumeById.get(entry.volume)
    if (volume && volume.id !== entry.volume) return false
    if (zone && zone.id !== book?.zone) return false
    return matchesCodexEntry(entry, terms)
  })
  const scoped = favoritesOnly
    ? matches.filter(({ id }) => favorites.has(id))
    : matches
  const results = chapter
    ? scoped.filter(({ category }) => category === chapter)
    : scoped
  const favoriteCount = matches.filter(
    ({ id, category }) =>
      favorites.has(id) && (!chapter || category === chapter)
  ).length
  const treeCounts = new Map<string, number>()
  for (const entry of available) {
    for (const key of [
      entry.volume,
      `${entry.volume}/${entry.category}`,
      volumeById.get(entry.volume)?.zone ?? '',
    ]) {
      treeCounts.set(key, (treeCounts.get(key) ?? 0) + 1)
    }
  }

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(saved))
    } catch {
      /* Keep state for this session. */
    }
  }, [saved])

  function toggle(kind: keyof Saved, id: string) {
    setSaved((previous) => ({
      ...previous,
      [kind]: previous[kind].includes(id)
        ? previous[kind].filter((value) => value !== id)
        : [...previous[kind], id],
    }))
  }

  function choose(zoneId = '', volumeId = '', chapterId = '') {
    if (globalSearch) setScope('volume')
    setSelection({ zone: zoneId, volume: volumeId, chapter: chapterId })
  }

  const pills = volume
    ? volume.categories.map((item) => ({
        ...item,
        count: scoped.filter(({ category }) => category === item.id).length,
      }))
    : volumes
        .filter((item) => !zone || item.zone === zone.id)
        .map((item) => ({
          id: item.id,
          label: item.title,
          color: item.accent[1],
          count: scoped.filter((entry) => entry.volume === item.id).length,
        }))

  return (
    <section className='studio-codex'>
      <StudioHeading
        title={t('Prompt gallery')}
        description={t('A visual dictionary of ready-to-use prompts')}
      >
        <div className='studio-codex-search-row'>
          <ResourceSearch
            label={t('Search prompts')}
            placeholder={t('Search names or tags, separated by commas')}
            value={search}
            onChange={setSearch}
          />
          <div
            className='studio-segmented'
            role='group'
            aria-label={t('Search scope')}
          >
            <Button
              size='sm'
              variant='ghost'
              aria-pressed={scope === 'all'}
              onClick={() => setScope('all')}
            >
              {t('All volumes')}
            </Button>
            <Button
              size='sm'
              variant='ghost'
              aria-pressed={scope === 'volume'}
              onClick={() => setScope('volume')}
            >
              {t('This volume')}
            </Button>
          </div>
        </div>
        {active && <StudioQueueBadge />}
      </StudioHeading>
      <div className='studio-codex-layout studio-resource-body'>
        <aside
          className='studio-codex-directory'
          aria-label={t('Volume directory')}
        >
          <header>
            <CodexIcon />
            <div>
              <h3>{t('Volume directory')}</h3>
              <p>
                {t('{{volumes}} volumes · {{entries}} entries', {
                  volumes: number(volumes.length),
                  entries: number(available.length),
                })}
              </p>
            </div>
          </header>
          <nav className='studio-codex-tree' aria-label={t('Volume directory')}>
            <Button
              variant='ghost'
              className='studio-tree-row'
              aria-current={!zone && !volume ? 'true' : undefined}
              onClick={() => choose()}
            >
              <strong>{t('All')}</strong>
              <span>{number(available.length)}</span>
            </Button>
            {zones.map((item) => (
              <section key={item.id} aria-label={item.title}>
                <Button
                  variant='ghost'
                  className='studio-tree-row studio-tree-zone'
                  aria-current={
                    zone?.id === item.id && !volume ? 'true' : undefined
                  }
                  onClick={() => choose(item.id)}
                >
                  <CodexIcon item={item} />
                  <strong>{item.title}</strong>
                  <span>{number(treeCounts.get(item.id) ?? 0)}</span>
                </Button>
                <ul>
                  {volumes
                    .filter(({ zone }) => zone === item.id)
                    .map((book) => (
                      <li key={book.id}>
                        <Button
                          variant='ghost'
                          className='studio-tree-row studio-tree-volume'
                          aria-expanded={volume?.id === book.id}
                          aria-current={
                            volume?.id === book.id && !chapter
                              ? 'true'
                              : undefined
                          }
                          onClick={() => choose(item.id, book.id)}
                        >
                          <ChevronRight className='studio-tree-chevron' />
                          <CodexIcon item={book} />
                          <span className='studio-tree-name'>
                            <small>{book.no}</small>
                            {book.title}
                          </span>
                          <span>{number(treeCounts.get(book.id) ?? 0)}</span>
                        </Button>
                        {volume?.id === book.id && (
                          <ul>
                            {book.categories.map((part) => (
                              <li key={part.id}>
                                <Button
                                  variant='ghost'
                                  className='studio-tree-row studio-tree-chapter'
                                  aria-current={
                                    chapter === part.id ? 'true' : undefined
                                  }
                                  onClick={() =>
                                    choose(item.id, book.id, part.id)
                                  }
                                >
                                  <i
                                    className='studio-codex-dot'
                                    style={{ backgroundColor: part.color }}
                                  />
                                  <span className='studio-tree-name'>
                                    {part.label}
                                  </span>
                                  <span>
                                    {number(
                                      treeCounts.get(`${book.id}/${part.id}`) ??
                                        0
                                    )}
                                  </span>
                                </Button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    ))}
                </ul>
              </section>
            ))}
          </nav>
          <p className='studio-codex-directory-tip'>
            {t(
              'Favorites, hidden entries and the prompt basket are saved in this browser'
            )}
          </p>
        </aside>
        <div className='studio-codex-main'>
          {(zone || volume) && (
            <div className='studio-codex-mobile-nav'>
              <Button size='sm' variant='outline' onClick={() => choose()}>
                <ChevronLeft /> {t('All volumes')}
              </Button>
              {volume && zone && (
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => choose(zone.id)}
                >
                  {zone.title}
                </Button>
              )}
            </div>
          )}
          <header className='studio-codex-hero'>
            <div className='studio-codex-hero-main'>
              <CodexIcon item={volume ?? zone} />
              <div>
                <span className='studio-codex-eyebrow'>
                  <i className='studio-codex-dot' />
                  {volume
                    ? `${volume.no} · ${volume.subtitle}`
                    : (zone?.subtitle ??
                      t('All volumes · {{volumeCount}} volumes', {
                        volumeCount: number(volumes.length),
                      }))}
                </span>
                <h3>{volume?.title ?? zone?.title ?? t('Prompt gallery')}</h3>
                <p>
                  {volume?.description ??
                    zone?.description ??
                    t(
                      'Explore art styles, composition, lighting, materials, portraits and anime. Copy a prompt or combine entries in the basket.'
                    )}
                </p>
                <span className='studio-codex-version'>
                  {t('Version')} {version}
                </span>
              </div>
              <div className='studio-codex-total'>
                <strong>
                  {number(
                    treeCounts.get(volume?.id ?? zone?.id ?? '') ??
                      available.length
                  )}
                </strong>
                <span>{t('Prompt entries')}</span>
              </div>
            </div>
            {!volume && !zone && (
              <div className='studio-codex-zones'>
                {zones.map((item) => (
                  <Button
                    variant='outline'
                    key={item.id}
                    onClick={() => choose(item.id)}
                  >
                    <CodexIcon item={item} />
                    <span>
                      <strong>{item.title}</strong>
                      <small>
                        {t('{{volumes}} volumes · {{entries}} entries', {
                          volumes: number(
                            volumes.filter(({ zone }) => zone === item.id)
                              .length
                          ),
                          entries: number(treeCounts.get(item.id) ?? 0),
                        })}
                      </small>
                    </span>
                    <ChevronRight />
                  </Button>
                ))}
              </div>
            )}
          </header>
          <div
            className='studio-codex-pills'
            role='group'
            aria-label={t(volume ? 'Chapters' : 'Volumes')}
          >
            <Button
              size='sm'
              variant='outline'
              aria-pressed={!chapter}
              onClick={() => choose(zone?.id, volume?.id)}
            >
              <i className='studio-codex-dot' /> {t('All')}{' '}
              <small>{number(scoped.length)}</small>
            </Button>
            {pills.map((item) => (
              <Button
                size='sm'
                variant='outline'
                key={item.id}
                aria-pressed={chapter === item.id}
                onClick={() => {
                  if (volume) choose(volume.zone, volume.id, item.id)
                  else choose(volumeById.get(item.id)?.zone, item.id)
                }}
              >
                <i
                  className='studio-codex-dot'
                  style={{ backgroundColor: item.color }}
                />{' '}
                {item.label} <small>{number(item.count)}</small>
              </Button>
            ))}
          </div>
          <div className='studio-codex-results'>
            <span>
              {t('{{countFormatted}} entries', {
                countFormatted: number(results.length),
              })}
            </span>
            <Button
              size='sm'
              variant='outline'
              aria-pressed={favoritesOnly}
              onClick={() => setFavoritesOnly(!favoritesOnly)}
            >
              <Star /> {t('Favorites')} {number(favoriteCount)}
            </Button>
            <Button
              size='sm'
              variant='outline'
              onClick={() => setManageHidden(true)}
            >
              <EyeOff /> {t('Manage hidden entries')}
              {hiddenEntries.length > 0 && ` · ${number(hiddenEntries.length)}`}
            </Button>
          </div>
          {results.length ? (
            <CodexGrid
              key={JSON.stringify([
                zone?.id,
                volume?.id,
                chapter,
                deferredSearch,
                scope,
                favoritesOnly,
              ])}
              entries={results}
              favorites={favorites}
              basket={basket}
              toggle={toggle}
              open={setDetail}
            />
          ) : (
            <EmptyState title={t('No matching prompts')} />
          )}
        </div>
      </div>
      {basketEntries.length > 0 && (
        <div
          className='studio-codex-basket'
          role='region'
          aria-label={t('Prompt basket')}
        >
          <strong>
            <Layers /> {t('Prompt basket')}{' '}
            <small>{number(basketEntries.length)}</small>
          </strong>
          <div className='studio-codex-basket-chips'>
            {basketEntries.map((entry) => (
              <Button
                key={entry.id}
                size='sm'
                variant='secondary'
                title={entry.tag}
                aria-label={t('Remove {{name}}', { name: entry.name })}
                onClick={() => toggle('basket', entry.id)}
              >
                {entry.name} <X />
              </Button>
            ))}
          </div>
          <div className='studio-codex-basket-actions'>
            <CodexCopy
              value={basketTerms.join(', ')}
              label={t('Copy all')}
              variant='outline'
            >
              {t('Copy all')}
            </CodexCopy>
            <Button
              size='sm'
              className='studio-primary'
              onClick={() => onUse(basketTerms)}
            >
              <WandSparkles /> {t('Go to image generation')}
            </Button>
            <Button
              size='sm'
              variant='ghost'
              onClick={() =>
                setSaved((previous) => ({ ...previous, basket: [] }))
              }
            >
              {t('Clear')}
            </Button>
          </div>
        </div>
      )}
      {detail && (
        <EntryDetail
          key={detail.id}
          entry={detail}
          added={basket.has(detail.id)}
          toggle={(id) => toggle('basket', id)}
          close={() => setDetail(undefined)}
        />
      )}
      <Dialog
        open={manageHidden}
        onOpenChange={setManageHidden}
        title={`${t('Manage hidden entries')} · ${t(
          '{{countFormatted}} entries',
          {
            countFormatted: number(hiddenEntries.length),
          }
        )}`}
        contentClassName='studio-prompt-dialog studio-codex-hidden-dialog sm:max-w-[560px]'
        bodyClassName='studio-codex-hidden-body'
        footerClassName='studio-codex-hidden-footer'
        footer={
          <>
            <Button variant='outline' onClick={() => setManageHidden(false)}>
              {t('Close')}
            </Button>
            <Button
              className='studio-codex-restore-all'
              disabled={!hiddenEntries.length}
              onClick={() => {
                setSaved((previous) => ({ ...previous, hidden: [] }))
                setManageHidden(false)
                toast.success(t('All hidden entries restored'))
              }}
            >
              <RotateCcw /> {t('Restore all')}
            </Button>
          </>
        }
      >
        {hiddenEntries.length ? (
          <ul className='studio-codex-hidden'>
            {hiddenEntries.map((entry) => (
              <li key={entry.id}>
                <EntryImage entry={entry} />
                <div className='studio-codex-hidden-text'>
                  <strong>{entry.name}</strong>
                  <span lang='en' title={entry.tag}>
                    {entry.tag}
                  </span>
                </div>
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => toggle('hidden', entry.id)}
                >
                  <Eye /> {t('Restore')}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            className='studio-codex-hidden-empty'
            icon={EyeOff}
            title={t('No hidden entries')}
            description={t(
              'Hide entries you do not want to see using the icon in the top right of each card'
            )}
          />
        )}
      </Dialog>
    </section>
  )
}

function CodexGrid({
  entries,
  favorites,
  basket,
  toggle,
  open,
}: {
  entries: CodexEntry[]
  favorites: Set<string>
  basket: Set<string>
  toggle: (kind: keyof Saved, id: string) => void
  open: (entry: CodexEntry) => void
}) {
  const { t } = useTranslation()
  const [limit, setLimit] = useState(batch)
  const more = entries.length > limit
  const sentinel = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (
      !more ||
      !sentinel.current ||
      typeof IntersectionObserver === 'undefined'
    ) {
      return
    }
    const observer = new IntersectionObserver(
      (targets) => {
        if (targets.some((target) => target.isIntersecting)) {
          setLimit((previous) => previous + batch)
        }
      },
      { rootMargin: '560px' }
    )
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [more, limit])
  return (
    <>
      <div className='studio-codex-grid'>
        {entries.slice(0, limit).map((entry) => {
          const volume = volumeById.get(entry.volume)
          const chapter = volume?.categories.find(
            ({ id }) => id === entry.category
          )
          const favorite = favorites.has(entry.id)
          return (
            <article key={entry.id} className='studio-codex-card'>
              <button
                type='button'
                className='studio-codex-preview'
                onClick={() => open(entry)}
                aria-label={t('Preview {{name}}', { name: entry.name })}
              >
                <EntryImage entry={entry} />
                {entry.hot && (
                  <span className='studio-codex-hot'>
                    <Flame /> {t('Popular')}
                  </span>
                )}
                {entry.images.length > 1 && (
                  <span className='studio-codex-image-count'>
                    <Layers aria-hidden='true' /> {entry.images.length}
                  </span>
                )}
              </button>
              <div className='studio-codex-card-body'>
                <div className='studio-codex-card-title'>
                  <h4>{entry.name}</h4>
                  <Button
                    size='icon-xs'
                    variant='ghost'
                    aria-label={
                      favorite
                        ? t('Remove from favorites')
                        : t('Add to favorites')
                    }
                    aria-pressed={favorite}
                    onClick={() => toggle('favorites', entry.id)}
                  >
                    <Star fill={favorite ? 'currentColor' : 'none'} />
                  </Button>
                  <Button
                    size='icon-xs'
                    variant='ghost'
                    aria-label={t('Hide entry')}
                    onClick={() => {
                      toggle('hidden', entry.id)
                      toast.info(
                        t(
                          'Entry hidden. You can restore it from Manage hidden entries.'
                        )
                      )
                    }}
                  >
                    <EyeOff />
                  </Button>
                </div>
                <CodexCopy
                  value={entry.tag}
                  label={t('Copy prompt')}
                  className='studio-codex-tag'
                >
                  <span lang='en'>{entry.tag}</span>
                </CodexCopy>
                <p>{entry.desc}</p>
                <div className='studio-codex-card-footer'>
                  <span>
                    <i
                      className='studio-codex-dot'
                      style={{ backgroundColor: chapter?.color }}
                    />{' '}
                    {volume?.title} / {chapter?.label}
                  </span>
                  <BasketButton
                    entry={entry}
                    added={basket.has(entry.id)}
                    toggle={(id) => toggle('basket', id)}
                  />
                </div>
              </div>
            </article>
          )
        })}
      </div>
      {more && (
        <Button
          ref={sentinel}
          variant='outline'
          className='mx-auto mt-4 flex'
          onClick={() => setLimit((previous) => previous + batch)}
        >
          {t('Load more')}
        </Button>
      )}
    </>
  )
}
