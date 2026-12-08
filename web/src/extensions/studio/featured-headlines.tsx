import { RectangleVertical } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Button, buttonVariants } from '@/components/ui/button'

import {
  headlineSection,
  headlineSections,
  type GalleryTemplate,
  type HeadlineSection,
} from './gallery-data'

const sectionGap = 12

export function FeaturedHeadlines(props: {
  templates: GalleryTemplate[]
  wallet: ReactNode
  renderCard: (item: GalleryTemplate, section: HeadlineSection) => ReactNode
}) {
  const { t } = useTranslation()
  const [current, setCurrent] = useState<HeadlineSection['id'] | 'all'>('all')
  const root = useRef<HTMLElement>(null)
  const header = useRef<HTMLElement>(null)

  useEffect(() => {
    const gallery = root.current
    const toolbar = header.current
    const scroller = gallery?.closest<HTMLElement>('.studio-content')
    if (!gallery || !toolbar || !scroller) return

    const sections = headlineSections
      .map(({ id }) => ({
        id,
        element: gallery.querySelector<HTMLElement>(`#studio-headlines-${id}`),
      }))
      .reverse()
    let frame = 0
    const updateCurrent = () => {
      frame = 0
      if (!toolbar.offsetHeight) return
      const boundary = toolbar.getBoundingClientRect().bottom + sectionGap + 4
      const visible = sections.find(
        ({ element }) =>
          element && element.getBoundingClientRect().top <= boundary
      )
      setCurrent(scroller.scrollTop > 2 ? (visible?.id ?? 'all') : 'all')
    }
    function scheduleUpdate() {
      if (!frame) frame = requestAnimationFrame(updateCurrent)
    }
    const observer = new ResizeObserver(() => {
      const lastHeight =
        scroller.clientHeight - toolbar.offsetHeight - sectionGap
      gallery.style.setProperty(
        '--studio-last-headline-min',
        `${Math.max(0, lastHeight)}px`
      )
      scheduleUpdate()
    })
    observer.observe(scroller)
    observer.observe(toolbar)
    sections.forEach(({ element }) => {
      if (element) observer.observe(element)
    })
    scroller.addEventListener('scroll', scheduleUpdate, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      scroller.removeEventListener('scroll', scheduleUpdate)
    }
  }, [])

  function goTo(id: HeadlineSection['id'] | 'all') {
    const target = root.current?.querySelector<HTMLElement>(
      `#studio-headlines-${id}`
    )
    if (!target) return

    const scroller = root.current?.closest<HTMLElement>('.studio-content')
    if (scroller && header.current) {
      scroller.scrollTop =
        id === 'all'
          ? 0
          : scroller.scrollTop +
            target.getBoundingClientRect().top -
            header.current.getBoundingClientRect().bottom -
            sectionGap
    }
    target.focus({ preventScroll: true })
    setCurrent(id)
  }

  const groups: Record<HeadlineSection['id'], GalleryTemplate[]> = {
    trending: [],
    douyin: [],
    xiaohongshu: [],
  }
  for (const item of props.templates) {
    groups[headlineSection(item).id].push(item)
  }

  return (
    <section ref={root} className='studio-gallery' data-view='featured'>
      <header
        ref={header}
        className='studio-gallery-header studio-headline-header'
      >
        <div>
          <h2 id='studio-headlines-all' tabIndex={-1}>
            {t('Inspiration headlines')}
          </h2>
          <p>
            {t(
              'Explore trending image ideas and remix them with your own subject'
            )}
          </p>
        </div>
        <div className='studio-gallery-tools'>
          <nav
            className='studio-source-tabs'
            aria-label={t('Inspiration headlines')}
          >
            {([{ id: 'all', title: 'All' }, ...headlineSections] as const).map(
              ({ id, title }) => (
                <a
                  key={id}
                  className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                  href={`#studio-headlines-${id}`}
                  aria-current={current === id ? 'location' : undefined}
                  onClick={(event) => {
                    if (
                      event.altKey ||
                      event.ctrlKey ||
                      event.metaKey ||
                      event.shiftKey
                    ) {
                      return
                    }
                    event.preventDefault()
                    goTo(id)
                  }}
                >
                  {t(title)}
                </a>
              )
            )}
          </nav>
          {props.wallet}
        </div>
      </header>
      <div className='studio-gallery-body studio-headline-sections'>
        {headlineSections.map((section) => (
          <HeadlineGroup
            key={section.id}
            section={section}
            items={groups[section.id]}
            renderCard={props.renderCard}
          />
        ))}
      </div>
    </section>
  )
}

function HeadlineGroup(props: {
  section: HeadlineSection
  items: GalleryTemplate[]
  renderCard: (item: GalleryTemplate, section: HeadlineSection) => ReactNode
}) {
  const { t } = useTranslation()
  const [category, setCategory] = useState('')
  const labels = new Map<string, boolean>()
  for (const item of props.items) {
    if (item.category) {
      labels.set(
        item.category,
        Boolean(item.builtIn || labels.get(item.category))
      )
    }
  }
  const selected = labels.has(category) ? category : ''
  const items = selected
    ? props.items.filter((item) => item.category === selected)
    : props.items
  const { section } = props
  const headingId = `studio-headlines-${section.id}-heading`

  return (
    <section
      id={`studio-headlines-${section.id}`}
      aria-labelledby={headingId}
      tabIndex={-1}
      className='studio-headline-section'
      data-headline-section={section.id}
    >
      <div className='studio-gallery-intro'>
        <div className='flex items-center gap-2.5'>
          <h3 id={headingId}>{t(section.title)}</h3>
          <span
            className='studio-ratio'
            aria-label={t('Aspect ratio {{ratio}}', { ratio: section.ratio })}
          >
            <RectangleVertical aria-hidden='true' /> {section.ratio}
          </span>
        </div>
        <p>{t(section.description)}</p>
      </div>
      {labels.size > 0 && (
        <div className='studio-filters' role='group' aria-label={t('Category')}>
          <Button
            size='sm'
            variant='outline'
            aria-pressed={!selected}
            onClick={() => setCategory('')}
          >
            {t('All')}
          </Button>
          {Array.from(labels, ([label, translate]) => (
            <Button
              key={label}
              size='sm'
              variant='outline'
              aria-pressed={selected === label}
              onClick={() => setCategory(label)}
            >
              {translate ? t(label) : label}
            </Button>
          ))}
        </div>
      )}
      {items.length ? (
        <div className='studio-card-grid'>
          {items.map((item) => props.renderCard(item, section))}
        </div>
      ) : (
        <EmptyState
          title={t('No matching templates')}
          className='studio-empty'
        />
      )}
    </section>
  )
}
