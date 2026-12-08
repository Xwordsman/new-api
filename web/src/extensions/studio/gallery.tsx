import { Link } from '@tanstack/react-router'
import {
  BookOpen,
  CircleCheck,
  CreditCard,
  FileText,
  ImageIcon,
  RectangleVertical,
  Search,
  WandSparkles,
} from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DialogDescription } from '@/components/ui/dialog'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { Template } from './api'
import { FeaturedHeadlines } from './featured-headlines'
import {
  headlineSection,
  templateKey,
  type GalleryTemplate,
  type HeadlineSection,
} from './gallery-data'

const galleryPages = {
  prompts: ['Prompt gallery', 'Browse prompts by category'],
  templates: ['Studio templates', 'Start with a template'],
} as const

export function StudioWallet({ className }: { className?: string }) {
  const { t } = useTranslation()
  return (
    <Button
      nativeButton={false}
      render={<Link to='/wallet' role='link' />}
      variant='outline'
      size='sm'
      className={className}
      aria-label={t('Online Top-up')}
      title={t('Online Top-up')}
    >
      <CreditCard /> <span>{t('Online Top-up')}</span>
    </Button>
  )
}

export function StudioHeading({
  title,
  description,
  children,
  leading,
  showAccount = false,
}: {
  title: string
  description?: string
  children?: ReactNode
  leading?: ReactNode
  showAccount?: boolean
}) {
  return (
    <header className='studio-gallery-header'>
      <div className='studio-heading-main'>
        {leading}
        <div>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
      </div>
      <div className='studio-heading-tools'>
        {children}
        <StudioWallet className='studio-wallet' />
        {showAccount && (
          <div className='studio-heading-account'>
            <ProfileDropdown />
          </div>
        )}
      </div>
    </header>
  )
}

const kinds = [
  ['image', 'Images'],
  ['video', 'Videos'],
  ['cover', 'Cover design'],
  ['note', 'Illustrated note'],
] as const

export function Gallery({
  view,
  templates,
  remix,
  openImage,
}: {
  view: 'featured' | 'prompts' | 'templates'
  templates: GalleryTemplate[]
  remix: (item: GalleryTemplate) => void
  openImage: () => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [category, setCategory] = useState('')
  const [industry, setIndustry] = useState('')
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState('')
  const [detail, setDetail] = useState<GalleryTemplate>()
  const headline = view === 'featured'
  const codex = view === 'prompts'
  const templateLibrary = view === 'templates'
  const templateItems = templates.filter((item) => !kind || item.kind === kind)
  const industries = [
    ...new Set(
      templateItems.flatMap((item) => (item.industry ? [item.industry] : []))
    ),
  ]
  const filters = [
    ...new Set(
      templateItems
        .flatMap((item) =>
          templateLibrary ? (item.styles ?? [item.category]) : [item.category]
        )
        .filter(Boolean)
    ),
  ]
  const items = templateItems.filter((item) => {
    if (industry && item.industry !== industry) return false
    if (
      category &&
      !(
        templateLibrary ? (item.styles ?? [item.category]) : [item.category]
      ).includes(category)
    ) {
      return false
    }
    const text = `${item.builtIn ? t(item.title) : item.title} ${item.builtIn ? t(item.category) : item.category} ${item.prompt}`
    return search
      .toLowerCase()
      .split(/[,，]/)
      .every((term) => text.toLowerCase().includes(term.trim()))
  })
  function notifyPromptCopy(success: boolean) {
    toast[success ? 'success' : 'error'](
      success ? t('Prompt copied') : t('Failed to copy to clipboard'),
      {
        id: 'studio-prompt-copy',
        position: 'top-center',
        duration: 2000,
        closeButton: false,
        richColors: false,
        className: 'studio-copy-toast',
        icon: success ? <CircleCheck aria-hidden='true' /> : undefined,
      }
    )
  }
  const searchField = (
    <InputGroup className='studio-search'>
      <InputGroupAddon>
        <Search />
      </InputGroupAddon>
      <InputGroupInput
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        aria-label={t(codex ? 'Search prompts' : 'Search templates')}
        placeholder={t(codex ? 'Search prompts' : 'Search templates')}
      />
    </InputGroup>
  )
  const categoryButtons = (className: string) => (
    <div role='group' aria-label={t('Category')} className={className}>
      {['', ...filters].map((entry) => (
        <Button
          key={entry}
          size='sm'
          variant='outline'
          aria-pressed={category === entry}
          onClick={() => setCategory(entry)}
        >
          {!entry ||
          templates.some(
            (item) =>
              item.builtIn &&
              (item.category === entry || item.styles?.includes(entry))
          )
            ? t(entry || 'All')
            : entry}
          {codex && (
            <small>
              {formatNumber(
                entry
                  ? templates.filter((item) => item.category === entry).length
                  : templates.length,
                locale
              )}
            </small>
          )}
        </Button>
      ))}
    </div>
  )
  const renderCard = (item: GalleryTemplate, section?: HeadlineSection) => {
    const name = item.builtIn ? t(item.title) : item.title
    let description = item.prompt
    if (item.description || item.builtIn) {
      const text = item.description ?? item.category
      description = item.builtIn ? t(text) : text
    }
    return (
      <article key={templateKey(item)} className='studio-template'>
        <Button
          variant='ghost'
          className='studio-template-preview'
          onClick={() => setDetail(item)}
          aria-label={name}
        >
          <TemplateImage item={item} />
          {templateLibrary && (
            <span className='studio-template-kind'>
              {t(kinds.find(([value]) => value === item.kind)?.[1] ?? 'Images')}
            </span>
          )}
        </Button>
        <div className='studio-template-body'>
          <div className='flex min-w-0 items-center gap-1.5'>
            {section && (
              <span className='studio-hot-badge'>{t(section.badge)}</span>
            )}
            <h4 className='truncate' title={name}>
              {name}
            </h4>
          </div>
          {templateLibrary ? (
            <div className='studio-template-tags'>
              {[
                ...new Set([
                  ...(item.styles ?? [item.category]),
                  ...(item.industry ? [item.industry] : []),
                ]),
              ].map((label) => (
                <span key={label}>{item.builtIn ? t(label) : label}</span>
              ))}
            </div>
          ) : (
            <p className='truncate' title={description}>
              {description}
            </p>
          )}
          {!templateLibrary && (
            <div className='studio-card-actions'>
              <Button
                size='sm'
                className='studio-primary min-w-0 flex-1 rounded-full'
                onClick={() => remix(item)}
              >
                <WandSparkles />
                <span className='truncate'>{t('Make this')}</span>
              </Button>
              <CopyButton
                value={item.prompt}
                tooltip={t('Copy prompt')}
                className='studio-icon-button'
                onCopy={section ? notifyPromptCopy : undefined}
              />
              <Button
                size='icon-sm'
                variant='ghost'
                className='studio-icon-button'
                title={t('View prompt')}
                aria-label={t('View prompt')}
                onClick={() => setDetail(item)}
              >
                <FileText />
              </Button>
            </div>
          )}
        </div>
      </article>
    )
  }
  const dialog = detail && (
    <PromptDialog
      item={detail}
      section={headline ? headlineSection(detail) : undefined}
      onCopy={notifyPromptCopy}
      onClose={() => setDetail(undefined)}
      onRemix={() => {
        setDetail(undefined)
        remix(detail)
      }}
    />
  )
  if (headline) {
    return (
      <>
        <FeaturedHeadlines
          templates={templates}
          wallet={<StudioWallet className='studio-wallet' />}
          renderCard={renderCard}
        />
        {dialog}
      </>
    )
  }
  const [title, description] = galleryPages[view]
  return (
    <section className='studio-gallery' data-view={view}>
      <header className='studio-gallery-header'>
        <div>
          <h2>{t(title)}</h2>
          <p>{t(description)}</p>
        </div>
        <div className='studio-gallery-tools'>
          {codex && searchField}
          <StudioWallet className='studio-wallet' />
        </div>
      </header>
      <div
        className={
          codex
            ? 'studio-gallery-body studio-codex-layout'
            : 'studio-gallery-body'
        }
      >
        {codex && (
          <aside
            className='studio-codex-directory'
            aria-label={t('Prompt categories')}
          >
            <header>
              <span className='studio-tile-icon'>
                <BookOpen />
              </span>
              <div>
                <strong>{t('Prompt categories')}</strong>
                <small>{t('Prompt gallery')}</small>
              </div>
            </header>
            {categoryButtons('studio-codex-links')}
          </aside>
        )}
        <div className='min-w-0'>
          {codex && (
            <div className='studio-codex-banner'>
              <span className='studio-tile-icon'>
                <BookOpen />
              </span>
              <div>
                <h3>{t('Prompt gallery')}</h3>
                <p>{t('Browse prompts by category')}</p>
              </div>
              <div className='studio-codex-total'>
                <strong>{formatNumber(templates.length, locale)}</strong>
                <small>{t('Prompts')}</small>
              </div>
            </div>
          )}
          {view === 'templates' && (
            <div className='flex flex-wrap items-center gap-3'>
              {searchField}
              <div
                className='studio-segmented'
                role='group'
                aria-label={t('Type')}
              >
                {([['', 'All'], ...kinds] as const).map(([value, label]) => (
                  <Button
                    key={value}
                    size='sm'
                    variant='ghost'
                    aria-pressed={kind === value}
                    onClick={() => {
                      setKind(value)
                      setCategory('')
                      setIndustry('')
                    }}
                  >
                    {t(label)}
                  </Button>
                ))}
              </div>
            </div>
          )}
          {templateLibrary && industries.length > 0 && (
            <div
              role='group'
              aria-label={t('Industry')}
              className='studio-filters studio-industry-filters'
            >
              {['', ...industries].map((entry) => (
                <Button
                  key={entry}
                  size='sm'
                  variant='outline'
                  aria-pressed={industry === entry}
                  onClick={() => {
                    setIndustry(entry)
                    setCategory('')
                  }}
                >
                  {t(entry || 'All')}
                </Button>
              ))}
            </div>
          )}
          {filters.length > 0 &&
            categoryButtons(
              codex ? 'studio-filters studio-codex-chips' : 'studio-filters'
            )}
          {(items.length > 0 || view === 'templates') && (
            <div className='studio-card-grid'>
              {view === 'templates' &&
                !kind &&
                !category &&
                !industry &&
                !search.trim() && (
                  <Button
                    variant='outline'
                    className='studio-custom-template'
                    onClick={openImage}
                  >
                    <span className='studio-tile-icon'>
                      <ImageIcon />
                    </span>
                    <strong>{t('Custom template')}</strong>
                    <small>{t('Create with your own reference image')}</small>
                  </Button>
                )}
              {items.map((item) => renderCard(item))}
            </div>
          )}
          {!items.length && (
            <EmptyState
              title={t('No matching templates')}
              className='studio-empty'
            />
          )}
        </div>
      </div>
      {dialog}
    </section>
  )
}

function PromptDialog(props: {
  item: GalleryTemplate
  section?: HeadlineSection
  onCopy: (success: boolean) => void
  onClose: () => void
  onRemix: () => void
}) {
  const { t } = useTranslation()
  const promptHeadingId = useId()
  const { item } = props
  const title = item.builtIn ? t(item.title) : item.title
  const category = item.builtIn ? t(item.category) : item.category
  const tags = new Set(item.styles)
  if (item.industry) tags.add(item.industry)
  const labels =
    item.tags ??
    [...tags]
      .filter(
        (label) =>
          label && label !== item.category && label !== 'Trending templates'
      )
      .map((label) => `#${item.builtIn ? t(label) : label}`)

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
      title={title}
      contentClassName='studio-prompt-dialog sm:max-w-[812px]'
      bodyClassName='studio-detail-layout'
      footerClassName='studio-detail-footer'
      footer={
        <>
          <CopyButton
            value={item.prompt}
            variant='outline'
            size='sm'
            aria-label={t('Copy prompt')}
            onCopy={props.onCopy}
          >
            {t('Copy prompt')}
          </CopyButton>
          <Button size='sm' className='studio-primary' onClick={props.onRemix}>
            <WandSparkles /> {t('Make this')}
          </Button>
        </>
      }
    >
      {(item.image || props.section) && (
        <div
          className='studio-detail-image'
          data-portrait={Boolean(props.section)}
          data-ratio={props.section?.ratio}
        >
          <TemplateImage item={item} />
        </div>
      )}
      <div className='studio-detail-content'>
        <div className='studio-detail-badges'>
          {props.section && (
            <>
              <Badge variant='secondary' className='studio-detail-trending'>
                {t(props.section.badge)}
              </Badge>
              <Badge variant='secondary'>
                <RectangleVertical aria-hidden='true' />
                {t('Aspect ratio {{ratio}}', { ratio: props.section.ratio })}
              </Badge>
            </>
          )}
          {category && <Badge variant='secondary'>{category}</Badge>}
        </div>
        {item.description && (
          <DialogDescription className='studio-detail-description'>
            {item.builtIn ? t(item.description) : item.description}
          </DialogDescription>
        )}
        <section aria-labelledby={promptHeadingId}>
          <div className='studio-prompt-heading'>
            <h3 id={promptHeadingId}>{t('Full prompt')}</h3>
            {props.section && item.tags && (
              <p>
                {t(
                  'Replace the text in quotation marks with your own to include it in the image'
                )}
              </p>
            )}
          </div>
          <p className='studio-prompt-copy'>{item.prompt}</p>
        </section>
        {labels.length > 0 && (
          <div className='studio-detail-badges'>
            {labels.map((label) => (
              <Badge key={label} variant='secondary'>
                {label}
              </Badge>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  )
}

export function TemplateImage({ item }: { item: Template }) {
  return item.image ? (
    <img src={item.image} alt='' loading='lazy' referrerPolicy='no-referrer' />
  ) : (
    <ImageIcon className='text-muted-foreground size-8' />
  )
}
