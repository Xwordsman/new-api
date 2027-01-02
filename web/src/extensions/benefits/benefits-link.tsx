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
import { Ticket } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { ExtensionFeatures } from '@/features/auth/types'
import { useIsAdmin } from '@/hooks/use-admin'
import { statusQueryOptions } from '@/lib/status-query'

export function BenefitsLink({ compact }: { compact?: boolean }) {
  const { t } = useTranslation()
  const isAdmin = useIsAdmin()
  const { data } = useQuery(statusQueryOptions)
  const features = data?.extension_features as ExtensionFeatures | undefined
  if (!features?.benefits && !isAdmin) return null
  const label = features?.benefits
    ? t('Invite and earn time')
    : t('Preview {{name}}', { name: t('Invite and earn time') })
  return (
    <Link
      to='/benefits'
      title={label}
      className='inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-violet-500/10 px-2 text-sm font-medium text-violet-700 hover:bg-violet-500/20 xl:px-3 dark:text-violet-300'
    >
      <Ticket className='size-4' aria-hidden />
      <span className={compact ? 'max-xl:sr-only' : undefined}>{label}</span>
    </Link>
  )
}
