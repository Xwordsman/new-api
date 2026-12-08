import type { Mode } from './api'
import catalog from './style-catalog.json'

export const { categories, tags } = catalog
export type StudioStyleTemplate = Omit<
  (typeof catalog.styles)[number],
  'target'
> & {
  target: Mode
}
export const styles = catalog.styles as StudioStyleTemplate[]
export const coverStyles = styles.filter((style) => style.target === 'cover')
export const noteStyles = [
  ...coverStyles,
  ...styles.filter((style) => style.target === 'note'),
]

export function matchesStyle(style: StudioStyleTemplate, query: string) {
  return (
    !query ||
    `${style.title}\n${style.description}`.toLowerCase().includes(query)
  )
}
