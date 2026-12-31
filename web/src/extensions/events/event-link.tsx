/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Gift, Sparkles, Zap } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { getNavigation } from './api'
import { foreground } from './format'

export function EventLink(props: { compact?: boolean }) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['events', 'navigation'],
    queryFn: getNavigation,
    staleTime: 15000,
    retry: false,
    refetchInterval: ({ state }) => {
      const data = state.data
      return data?.link
        ? Math.min(30000, Math.max(1000, (data.link.ends_at - data.now) * 1000))
        : 30000
    },
  })
  const link = query.data?.link
  if (!link || query.isError) return null
  const Icon = { gift: Gift, sparkles: Sparkles, zap: Zap }[link.icon]
  const label =
    link.slug === 'new-year-2027' && link.nav_label === 'New Year'
      ? t('New Year')
      : link.nav_label
  return (
    <Link
      to='/events/$slug'
      params={{ slug: link.slug }}
      aria-label={label}
      title={label}
      className='event-link inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm font-bold hover:opacity-90'
      style={{ backgroundColor: link.color, color: foreground(link.color) }}
    >
      <Icon className='size-4' aria-hidden />
      <span
        className={
          props.compact
            ? 'hidden max-w-24 truncate xl:inline'
            : 'max-w-20 truncate'
        }
      >
        {label}
      </span>
    </Link>
  )
}
