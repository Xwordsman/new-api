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
import { useMutation } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { updateUserSettings } from '@/features/profile/api'
import { parseUserSettings } from '@/features/profile/lib/format'
import type { UserProfile } from '@/features/profile/types'
import { SettingsSwitchField } from '@/features/system-settings/components/settings-form-layout'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

type PrivacyCardProps = {
  profile: UserProfile
  onUpdate: () => void
}

export function PrivacyCard(props: PrivacyCardProps) {
  const { t } = useTranslation()
  const [recordIpLog, setRecordIpLog] = useState(() =>
    Boolean(parseUserSettings(props.profile.setting).record_ip_log)
  )

  const save = useMutation({
    mutationFn: async () => {
      const response = await updateUserSettings({ record_ip_log: recordIpLog })
      if (!response.success) {
        throw createServerError(response, t('Failed to update settings'))
      }
    },
    onSuccess: () => {
      toast.success(t('Settings updated successfully'))
      props.onUpdate()
    },
    onError: (error) =>
      handleServerError(error, t('Failed to update settings')),
  })

  return (
    <Card
      data-card-hover='false'
      className='gap-3 p-3 sm:flex-row sm:items-center sm:gap-6 sm:p-4'
    >
      <SettingsSwitchField
        controlId='security-record-ip'
        label={t('Show IP addresses in my logs')}
        description={t(
          'API IP addresses are retained for security. This setting controls their visibility in your logs.'
        )}
        checked={recordIpLog}
        onCheckedChange={setRecordIpLog}
        disabled={save.isPending}
        className='flex-1 py-0'
      />
      <Button
        type='button'
        onClick={() => save.mutate()}
        disabled={save.isPending}
      >
        {save.isPending && <Loader2 className='size-4 animate-spin' />}
        {save.isPending ? t('Saving...') : t('Save Settings')}
      </Button>
    </Card>
  )
}
