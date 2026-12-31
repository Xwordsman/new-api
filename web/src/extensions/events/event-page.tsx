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
import { CalendarDays } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { PublicLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { useAuthStore } from '@/stores/auth-store'

import { getEvent } from './api'
import { EventView } from './event-view'
import { NewYearView } from './new-year-view'

export function EventPage(props: { slug?: string }) {
  const { t } = useTranslation()
  const user = useAuthStore((s) => s.auth.user)
  const query = useQuery({
    queryKey: ['events', 'page', props.slug, user?.id, user?.group],
    queryFn: () => getEvent(props.slug),
    refetchInterval: ({ state }) => {
      const data = state.data
      if (!data) return 30000
      const transitions = [
        data.event.starts_at,
        data.event.ends_at,
        ...data.groups.flatMap((g) => [g.until, g.next?.starts_at ?? 0]),
      ]
      const next = Math.min(
        ...transitions.filter((at) => at > data.now),
        data.now + 30
      )
      return (next - data.now) * 1000
    },
  })
  const View = query.data?.event.new_year ? NewYearView : EventView
  return (
    <PublicLayout showMainContainer={false}>
      <main className='pt-[var(--app-header-height)]'>
        {query.isPending && <LoadingState />}
        {query.isError && <ErrorState onRetry={() => void query.refetch()} />}
        {query.isSuccess && !query.data && (
          <EmptyState
            className='mt-20'
            title={t('No event available')}
            icon={CalendarDays}
          />
        )}
        {query.isSuccess && query.data && (
          <View
            key={`${query.data.event.slug}-${query.data.revision}`}
            data={query.data}
            receivedAt={query.dataUpdatedAt}
          />
        )}
      </main>
    </PublicLayout>
  )
}
