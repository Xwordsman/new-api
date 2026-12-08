import catalog from './codex-catalog.json'

export const { entries, volumes, zones, version } = catalog
export const volumeById = new Map(volumes.map((volume) => [volume.id, volume]))
export const entryById = new Map(entries.map((entry) => [entry.id, entry]))
export const storageKey = 'studio:prompt-codex:v1'
export type CodexEntry = (typeof entries)[number]
export type Saved = { favorites: string[]; hidden: string[]; basket: string[] }

export function loadSaved(): Saved {
  try {
    const data: Partial<Saved> = JSON.parse(
      localStorage.getItem(storageKey) ?? '{}'
    )
    const valid = (ids?: string[]) =>
      Array.isArray(ids)
        ? [...new Set(ids.filter((id) => entryById.has(id)))]
        : []
    return {
      favorites: valid(data.favorites),
      hidden: valid(data.hidden),
      basket: valid(data.basket),
    }
  } catch {
    return { favorites: [], hidden: [], basket: [] }
  }
}

export function codexSearchTerms(search: string) {
  return search
    .toLowerCase()
    .split(/[,，]+/)
    .map((term) => term.trim())
    .filter(Boolean)
}

export function matchesCodexEntry(entry: CodexEntry, terms: string[]) {
  if (!terms.length) return true
  const book = volumeById.get(entry.volume)
  const category = book?.categories.find(({ id }) => id === entry.category)
  const text = [
    entry.name,
    entry.tag,
    entry.desc,
    book?.title,
    category?.label,
    ...(entry.aliases ?? []),
  ]
    .join('\n')
    .toLowerCase()
  return terms.every((term) => text.includes(term))
}
