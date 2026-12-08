import { useQuery } from '@tanstack/react-query'
import { Layers } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { useAuthStore } from '@/stores/auth-store'

import { studio, studioKey } from './api'

export function StudioQueueBadge() {
  const { t, i18n } = useTranslation()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const queue = useQuery({
    queryKey: [...studioKey, 'queue', userId],
    queryFn: ({ signal }) => studio.queue(signal),
    enabled: userId != null,
    refetchInterval: 5_000,
    staleTime: 3_000,
    retry: false,
    meta: { errorToast: false },
  })
  let label = t('Loading…')
  if (queue.isError) {
    label = t('Queue status unavailable')
  } else if (queue.data?.enabled) {
    const locale = toIntlLocale(i18n.resolvedLanguage ?? i18n.language)
    const counts = {
      running: formatNumber(queue.data.running, locale),
      queued: formatNumber(queue.data.queued, locale),
    }
    label =
      queue.data.user_limit > 0
        ? t('Running {{running}} · Queued {{queued}} / Limit {{limit}}', {
            ...counts,
            limit: formatNumber(queue.data.user_limit, locale),
          })
        : t('Running {{running}} · Queued {{queued}}', counts)
  } else if (queue.data) {
    label = t('Concurrency limits are disabled')
  }

  return (
    <Badge variant='outline' className='studio-queue-badge' role='status'>
      <Layers aria-hidden='true' />
      <span>{label}</span>
    </Badge>
  )
}
