import {
  BookOpen,
  Camera,
  Castle,
  Droplet,
  Eye,
  Hand,
  Layers,
  Mountain,
  Palette,
  ShoppingBag,
  Shirt,
  Sparkles,
  Sun,
  Swords,
  UserRound,
} from 'lucide-react'
import { useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'

import { volumeById, type CodexEntry } from './codex-data'

const icons = {
  palette: Palette,
  camera: Camera,
  sun: Sun,
  droplet: Droplet,
  layers: Layers,
  user: UserRound,
  mountain: Mountain,
  shopping: ShoppingBag,
  sparkles: Sparkles,
  eye: Eye,
  shirt: Shirt,
  hand: Hand,
  swords: Swords,
  castle: Castle,
}

export function CodexIcon({
  item,
}: {
  item?: { icon: string; accent: string[] }
}) {
  const Icon = (item && icons[item.icon as keyof typeof icons]) || BookOpen
  return (
    <span
      className='studio-resource-icon'
      aria-hidden='true'
      style={
        item
          ? ({
              '--entry-light': item.accent[0],
              '--entry-dark': item.accent[1],
            } as CSSProperties)
          : undefined
      }
    >
      <Icon />
    </span>
  )
}

export function EntryImage({
  entry,
  index = 0,
}: {
  entry: CodexEntry
  index?: number
}) {
  const { t } = useTranslation()
  const source = entry.images[index]
  const [failed, setFailed] = useState<string>()
  const icon = volumeById.get(entry.volume)?.icon
  const Icon = icons[icon as keyof typeof icons] ?? BookOpen
  return (
    <span
      className='studio-codex-art'
      style={{
        background: `linear-gradient(145deg, ${entry.swatch.join(', ')})`,
      }}
    >
      {source && failed !== source ? (
        <img
          src={`/studio/codex/${source}`}
          alt={entry.name}
          loading='lazy'
          decoding='async'
          onError={() => setFailed(source)}
        />
      ) : (
        <span
          className='studio-codex-no-art'
          aria-label={t('Prompt reference')}
        >
          <Icon aria-hidden='true' />
          <span lang='en'>{entry.tag}</span>
        </span>
      )}
    </span>
  )
}
