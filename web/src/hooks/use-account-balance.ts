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
import { useTranslation } from 'react-i18next'

import { getUserProfile } from '@/features/profile/api'
import { createServerError } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

export function useAccountBalance(enabled = true) {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  return useQuery({
    queryKey: ['account-balance', user?.id],
    queryFn: async () => {
      const response = await getUserProfile()
      if (
        !response.success ||
        !response.data ||
        response.data.id !== user?.id
      ) {
        throw createServerError(response, t('Failed to load profile'))
      }
      return {
        quota: response.data.quota,
        usedQuota: response.data.used_quota,
        requestCount: response.data.request_count,
      }
    },
    enabled: enabled && !!user,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    meta: { errorToast: false },
  })
}
