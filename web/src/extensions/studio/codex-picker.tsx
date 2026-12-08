import { Check, Plus } from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import { PopoverTitle } from '@/components/ui/popover'
import { ScrollArea } from '@/components/ui/scroll-area'

import { CodexIcon, EntryImage } from './codex-art'
import {
  codexSearchTerms,
  entries,
  loadSaved,
  matchesCodexEntry,
  volumes,
} from './codex-data'
import { ResourceSearch } from './resource-search'

const batch = 36

export default function CodexPicker({
  prompt,
  append,
}: {
  prompt: string
  append: (term: string) => void
}) {
  const { t } = useTranslation()
  const [hidden] = useState(() => new Set(loadSaved().hidden))
  const [search, setSearch] = useState('')
  const [volume, setVolume] = useState('')
  const [limit, setLimit] = useState(batch)
  const query = useDeferredValue(search)
  const terms = codexSearchTerms(query)
  const currentPrompt = prompt.toLowerCase()
  const results = entries.filter(
    (entry) =>
      !hidden.has(entry.id) &&
      (!volume || entry.volume === volume) &&
      matchesCodexEntry(entry, terms)
  )
  return (
    <>
      <div className='studio-codex-picker-heading'>
        <PopoverTitle>{t('Prompt gallery')}</PopoverTitle>
        <span>{t('Click to add to your prompt')}</span>
      </div>
      <ResourceSearch
        label={t('Search prompts')}
        placeholder={t('Search prompts, separated by commas')}
        value={search}
        onChange={(value) => {
          setSearch(value)
          setLimit(batch)
        }}
      />
      <div
        className='studio-picker-filters studio-codex-picker-filters'
        role='group'
        aria-label={t('Volumes')}
      >
        <Button
          type='button'
          variant='outline'
          size='xs'
          aria-pressed={!volume}
          onClick={() => {
            setVolume('')
            setLimit(batch)
          }}
        >
          {t('All')}
        </Button>
        {volumes.map((book) => (
          <Button
            key={book.id}
            type='button'
            variant='outline'
            size='xs'
            aria-pressed={volume === book.id}
            onClick={() => {
              setVolume(book.id)
              setLimit(batch)
            }}
          >
            <CodexIcon item={book} /> {book.title}
          </Button>
        ))}
      </div>
      {results.length ? (
        <ScrollArea
          key={JSON.stringify([volume, query])}
          className='studio-picker-scroll'
        >
          <div className='studio-codex-picker-list'>
            {results.slice(0, limit).map((entry) => {
              const added = currentPrompt.includes(
                entry.tag.trim().toLowerCase()
              )
              return (
                <Button
                  key={entry.id}
                  type='button'
                  variant='ghost'
                  aria-pressed={added}
                  onClick={() => append(entry.tag)}
                  title={entry.tag}
                >
                  <span className='studio-codex-picker-thumb'>
                    <EntryImage entry={entry} />
                  </span>
                  <span className='studio-codex-picker-term'>
                    <strong className='studio-picker-name'>{entry.name}</strong>
                    <span lang='en' className='studio-picker-name'>
                      {entry.tag}
                    </span>
                  </span>
                  {added ? <Check /> : <Plus />}
                </Button>
              )
            })}
          </div>
          {limit < results.length && (
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='mx-auto my-2 flex'
              onClick={() => setLimit((prev) => prev + batch)}
            >
              {t('Load more')}
            </Button>
          )}
        </ScrollArea>
      ) : (
        <EmptyState title={t('No matching prompts')} />
      )}
    </>
  )
}
