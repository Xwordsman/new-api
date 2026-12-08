import {
  ChevronLeft,
  ChevronRight,
  Eye,
  ImageUp,
  WandSparkles,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { Media } from './api'
import { ReferenceInput } from './components'
import { StudioHeading } from './gallery'
import { ResourceSearch } from './resource-search'
import { StudioQueueBadge } from './studio-queue-badge'
import {
  categories,
  matchesStyle,
  styles,
  tags,
  type StudioStyleTemplate,
} from './style-data'

const targets = [
  ['image', 'Image generation'],
  ['video', 'Video'],
  ['cover', 'AI cover'],
  ['note', 'Notes'],
] as const
const targetLabels = Object.fromEntries(targets)
const countLabels: Partial<Record<string, string>> = {
  note: 'Default cover count',
  video: 'Default video count',
}
const categoryLabels = new Map(categories.map(({ id, label }) => [id, label]))
const tagLabels = new Map(tags.map(({ id, label }) => [id, label]))

function StyleTags({ style }: { style: StudioStyleTemplate }) {
  return (
    <div className='studio-resource-tags'>
      {style.tags.map((tag) => (
        <Badge variant='secondary' key={tag}>
          {tagLabels.get(tag) ?? tag}
        </Badge>
      ))}
    </div>
  )
}

function FilterRail({
  label,
  values,
  value,
  select,
  arrows = false,
}: {
  label: string
  values: { id: string; label: string }[]
  value: string
  select: (value: string) => void
  arrows?: boolean
}) {
  const { t } = useTranslation()
  const rail = useRef<HTMLDivElement>(null)
  return (
    <div className='studio-template-rail-wrap'>
      {arrows && (
        <Button
          variant='ghost'
          size='icon-xs'
          aria-label={t('Previous')}
          onClick={() =>
            rail.current?.scrollBy({ left: -250, behavior: 'smooth' })
          }
        >
          <ChevronLeft />
        </Button>
      )}
      <div
        className='studio-template-rail'
        ref={rail}
        role='group'
        aria-label={label}
      >
        {[{ id: '', label: t('All') }, ...values].map((option) => (
          <Button
            size='sm'
            variant='outline'
            key={option.id}
            aria-pressed={value === option.id}
            onClick={() => select(option.id)}
          >
            {option.label}
          </Button>
        ))}
      </div>
      {arrows && (
        <Button
          variant='ghost'
          size='icon-xs'
          aria-label={t('Next')}
          onClick={() =>
            rail.current?.scrollBy({ left: 250, behavior: 'smooth' })
          }
        >
          <ChevronRight />
        </Button>
      )}
    </div>
  )
}

export default function TemplateLibrary({
  active,
  onApply,
  onReferences,
  referenceLimit,
}: {
  active: boolean
  onApply: (style: StudioStyleTemplate) => void
  onReferences: (media: Media[]) => void
  referenceLimit: number
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [search, setSearch] = useState('')
  const [target, setTarget] = useState('')
  const [category, setCategory] = useState('')
  const [tag, setTag] = useState('')
  const [detail, setDetail] = useState<StudioStyleTemplate>()
  const query = search.trim().toLowerCase()
  const results = styles.filter(
    (style) =>
      (!target || style.target === target) &&
      (!category || style.category === category) &&
      (!tag || style.tags.includes(tag)) &&
      matchesStyle(style, query)
  )

  function apply(style: StudioStyleTemplate) {
    setDetail(undefined)
    onApply(style)
  }

  return (
    <section className='studio-template-library'>
      <StudioHeading
        title={t('Style template library')}
        description={t(
          'Find templates by industry and style and apply them in one click'
        )}
      >
        {active && <StudioQueueBadge />}
      </StudioHeading>
      <div className='studio-resource-body'>
        <div className='studio-template-toolbar'>
          <div className='studio-template-search-row'>
            <ResourceSearch
              label={t('Search templates')}
              placeholder={t('Search template titles or descriptions')}
              value={search}
              onChange={setSearch}
            />
            <div
              className='studio-segmented'
              role='group'
              aria-label={t('Type')}
            >
              {([['', 'All'], ...targets] as const).map(([value, label]) => (
                <Button
                  key={value}
                  size='sm'
                  variant='ghost'
                  aria-pressed={target === value}
                  onClick={() => setTarget(value)}
                >
                  {t(label)}
                </Button>
              ))}
            </div>
          </div>
          <FilterRail
            label={t('Industry')}
            values={categories}
            value={category}
            select={setCategory}
            arrows
          />
          <FilterRail
            label={t('Style tags')}
            values={tags}
            value={tag}
            select={setTag}
          />
        </div>
        <div className='studio-template-library-grid'>
          <ReferenceInput
            media={[]}
            limit={referenceLimit}
            onChange={onReferences}
            customPicker={
              <>
                <span className='studio-resource-icon studio-custom-icon'>
                  <ImageUp />
                </span>
                <strong>{t('Custom template')}</strong>
                <small>
                  {t('Upload reference images to create a similar work')}
                </small>
              </>
            }
          />
          {results.map((style) => (
            <article key={style.id} className='studio-library-template'>
              <div className='studio-library-template-media'>
                <img
                  src={`/studio/templates/${style.image}`}
                  alt={style.title}
                  loading='lazy'
                  decoding='async'
                />
                <Badge variant='secondary' className='studio-template-target'>
                  {t(targetLabels[style.target])}
                </Badge>
                <div className='studio-library-template-actions'>
                  <Button
                    size='sm'
                    className='studio-primary'
                    onClick={() => apply(style)}
                  >
                    <WandSparkles /> {t('Use template')}
                  </Button>
                  <Button
                    size='sm'
                    variant='secondary'
                    onClick={() => setDetail(style)}
                  >
                    <Eye /> {t('View details')}
                  </Button>
                </div>
              </div>
              <div className='studio-library-template-meta'>
                <h3 title={style.title}>{style.title}</h3>
                <StyleTags style={style} />
              </div>
            </article>
          ))}
        </div>
        {!results.length && <EmptyState title={t('No matching templates')} />}
      </div>
      <Dialog
        open={Boolean(detail)}
        onOpenChange={(open) => {
          if (!open) setDetail(undefined)
        }}
        title={detail?.title}
        contentClassName='studio-prompt-dialog studio-resource-dialog sm:max-w-[820px]'
        footerClassName='studio-resource-dialog-footer'
        footer={
          detail && (
            <>
              <Button variant='outline' onClick={() => setDetail(undefined)}>
                {t('Close')}
              </Button>
              <Button className='studio-primary' onClick={() => apply(detail)}>
                <WandSparkles /> {t('Use template')}
              </Button>
            </>
          )
        }
      >
        {detail && (
          <div className='studio-resource-detail'>
            <img
              className='studio-resource-detail-image'
              src={`/studio/templates/${detail.image}`}
              alt={detail.title}
            />
            <div className='studio-resource-detail-info'>
              <p className='text-muted-foreground'>{detail.description}</p>
              <dl>
                {[
                  [t('Type'), t(targetLabels[detail.target])],
                  [t('Industry'), categoryLabels.get(detail.category)],
                  [t('Default aspect ratio'), detail.defaults.ratio],
                  [
                    t('Default resolution'),
                    detail.defaults.resolution.endsWith('k')
                      ? detail.defaults.resolution.toUpperCase()
                      : detail.defaults.resolution,
                  ],
                  [
                    t(countLabels[detail.target] ?? 'Default image count'),
                    formatNumber(detail.defaults.count, locale),
                  ],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <StyleTags style={detail} />
            </div>
          </div>
        )}
      </Dialog>
    </section>
  )
}
