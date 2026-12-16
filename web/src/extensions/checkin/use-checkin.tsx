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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { Turnstile } from '@/components/turnstile'
import { Button } from '@/components/ui/button'
import { useStatus } from '@/hooks/use-status'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { useAuthStore } from '@/stores/auth-store'

import { CHECKIN_QUERY_KEY, claimCheckin, getCheckinDashboard } from './api'

export function useCheckinDashboard(
  month?: string,
  mode: 'live' | 'history' = 'live'
) {
  const userId = useAuthStore((state) => state.auth.user?.id)
  return useQuery({
    queryKey: [...CHECKIN_QUERY_KEY, 'dashboard', userId, month],
    queryFn: () => getCheckinDashboard(month),
    enabled: !!userId && (mode === 'live' || !!month),
    staleTime: mode === 'history' ? 60_000 : 0,
    refetchInterval: mode === 'live' ? 60_000 : false,
  })
}

export function useCheckin(options?: { confirm?: boolean }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()
  const { status } = useStatus()
  const [month, setMonth] = useState<string>()
  const [verificationOpen, setVerificationOpen] = useState(false)
  const [token, setToken] = useState('')
  const [challenge, setChallenge] = useState(0)
  const dashboard = useCheckinDashboard(month)
  const claim = useMutation({
    mutationFn: claimCheckin,
    retry: false,
    onSuccess: async (record) => {
      setVerificationOpen(false)
      toast.success(
        t('Check-in successful! Earned {{quota}} quota', {
          quota: formatQuotaWithCurrency(record.quota_awarded, {
            locale,
            abbreviate: false,
          }),
        })
      )
      await queryClient.invalidateQueries({ queryKey: ['account-balance'] })
    },
    onSettled: async () => {
      setToken('')
      setChallenge((value) => value + 1)
      await queryClient.invalidateQueries({ queryKey: CHECKIN_QUERY_KEY })
    },
  })
  const data = dashboard.data

  const onClaim = () => {
    if (!data?.claimable || claim.isPending) return
    if (options?.confirm || data.verification_required) {
      setToken('')
      setChallenge((value) => value + 1)
      setVerificationOpen(true)
    } else claim.mutate(undefined)
  }
  const rewardDescription =
    data?.rules?.reward_mode === 'fixed'
      ? t('Check in daily to receive a fixed quota reward')
      : t('Check in daily to receive random quota rewards')
  const onOpenChange = (open: boolean) => {
    if (claim.isPending) return
    setVerificationOpen(open)
    setToken('')
  }
  const submit = () => {
    if (
      !data?.claimable ||
      claim.isPending ||
      (data.verification_required && !token)
    ) {
      return
    }
    claim.mutate(data.verification_required ? token : undefined)
  }
  const widget =
    data?.verification_required &&
    (status?.turnstile_site_key ? (
      <div className='space-y-4'>
        <Turnstile
          key={challenge}
          siteKey={status.turnstile_site_key}
          onVerify={setToken}
          onExpire={() => setToken('')}
        />
        <Button
          variant='ghost'
          size='sm'
          disabled={claim.isPending}
          onClick={() => {
            setToken('')
            setChallenge((value) => value + 1)
          }}
        >
          {t('Retry verification')}
        </Button>
      </div>
    ) : (
      <p className='text-muted-foreground text-sm'>
        {t(
          'Check-in verification is not configured. Please contact an administrator.'
        )}
      </p>
    ))
  let verification = null
  if (verificationOpen && options?.confirm) {
    verification = (
      <ConfirmDialog
        open={verificationOpen}
        onOpenChange={onOpenChange}
        title={t('Daily Check-in')}
        desc={
          <div className='space-y-1.5'>
            <p>{rewardDescription}</p>
            {data?.verification_required && (
              <p>{t('Please complete the security check to continue.')}</p>
            )}
          </div>
        }
        className='data-[size=default]:max-w-[min(24rem,calc(100vw-1rem))] max-[360px]:px-2.5'
        confirmText={t('Confirm')}
        handleConfirm={submit}
        isLoading={claim.isPending}
        disabled={!data?.claimable || (data.verification_required && !token)}
      >
        {widget}
      </ConfirmDialog>
    )
  } else if (verificationOpen) {
    verification = (
      <Dialog
        open={verificationOpen}
        onOpenChange={onOpenChange}
        title={t('Security Check')}
        description={t('Please complete the security check to continue.')}
        contentClassName='sm:max-w-md'
        footer={
          <Button
            disabled={!token || claim.isPending || !data?.claimable}
            onClick={submit}
          >
            {t('Verify and check in')}
          </Button>
        }
      >
        {widget}
      </Dialog>
    )
  }
  return {
    dashboard,
    data,
    pending: claim.isPending || dashboard.isFetching,
    onClaim,
    verification,
    rewardDescription,
    setMonth,
  }
}
