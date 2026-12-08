import { Check, ChevronDown, Palette, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { ScrollArea } from '@/components/ui/scroll-area'

import { ResourceSearch } from './resource-search'
import {
  categories,
  matchesStyle,
  noteStyles,
  styles,
  type StudioStyleTemplate,
} from './style-data'

export function StylePicker({
  target = 'image',
  style,
  selectedTemplateId,
  onChange,
  disabled,
}: {
  target?: 'image' | 'video' | 'note'
  style?: string
  selectedTemplateId?: string
  onChange: (style?: StudioStyleTemplate) => void
  disabled: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  let label = t('Image style')
  if (target === 'note') label = t('Note style')
  if (target === 'video') label = t('Video style')
  return (
    <div
      className='studio-style-control'
      data-selected={Boolean(style) || undefined}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          disabled={disabled}
          render={<Button type='button' size='sm' variant='ghost' />}
        >
          <Palette /> {style ?? label}{' '}
          {!style && <ChevronDown className='size-3' />}
        </PopoverTrigger>
        {open && (
          <PopoverContent
            align='start'
            sideOffset={8}
            className='studio-picker studio-style-picker'
            aria-label={label}
          >
            <StyleOptions
              target={target}
              selected={selectedTemplateId}
              onSelect={(entry) => {
                onChange(entry)
                setOpen(false)
              }}
            />
          </PopoverContent>
        )}
      </Popover>
      {style && (
        <Button
          type='button'
          size='icon-xs'
          variant='ghost'
          aria-label={t('Remove {{name}}', { name: style })}
          onClick={() => onChange()}
          disabled={disabled}
        >
          <X className='size-3' />
        </Button>
      )}
    </div>
  )
}

function StyleOptions({
  target,
  selected,
  onSelect,
}: {
  target: 'image' | 'video' | 'note'
  selected?: string
  onSelect: (style: StudioStyleTemplate) => void
}) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [industry, setIndustry] = useState('')
  const query = search.trim().toLowerCase()
  const entries =
    target === 'note'
      ? noteStyles
      : styles.filter((style) => style.target === target)
  const styleCategories = new Set(entries.map((style) => style.category))
  const results = entries.filter(
    (style) =>
      (!industry || style.category === industry) && matchesStyle(style, query)
  )
  return (
    <>
      <ResourceSearch
        label={t('Search styles')}
        placeholder={t('Search styles')}
        value={search}
        onChange={setSearch}
      />
      <div
        className='studio-picker-filters'
        role='group'
        aria-label={t('Industry')}
      >
        {[
          { id: '', label: t('All') },
          ...categories.filter(({ id }) => styleCategories.has(id)),
        ].map(({ id, label }) => (
          <Button
            key={id}
            type='button'
            variant='outline'
            size='xs'
            aria-pressed={industry === id}
            onClick={() => setIndustry(id)}
          >
            {label}
          </Button>
        ))}
      </div>
      {results.length ? (
        <ScrollArea
          key={JSON.stringify([industry, query])}
          className={
            target === 'video'
              ? 'studio-video-style-scroll'
              : 'studio-picker-scroll'
          }
        >
          <div className='studio-style-grid'>
            {results.map((style) => (
              <Button
                key={style.id}
                type='button'
                variant='ghost'
                aria-pressed={selected === style.id}
                onClick={() => onSelect(style)}
                title={style.title}
              >
                <span className='studio-style-thumb'>
                  <img
                    src={`/studio/templates/${style.image}`}
                    alt=''
                    loading='lazy'
                    decoding='async'
                  />
                  {selected === style.id && (
                    <span className='studio-style-check'>
                      <Check />
                    </span>
                  )}
                </span>
                <span className='studio-picker-name'>{style.title}</span>
              </Button>
            ))}
          </div>
        </ScrollArea>
      ) : (
        <EmptyState title={t('No matching templates')} />
      )}
    </>
  )
}
