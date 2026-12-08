import { useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { studio, studioKey, type Work } from './api'

export function DeleteWorkDialog({
  work,
  onClose,
  onDelete,
}: {
  work?: Work
  onClose: () => void
  onDelete: (id: string) => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [busy, setBusy] = useState(false)

  return (
    <ConfirmDialog
      open={Boolean(work)}
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
      title={t('Delete work')}
      desc={t('The saved result will be removed from your works.')}
      destructive
      confirmText={t('Delete')}
      isLoading={busy}
      handleConfirm={async () => {
        if (!work) return
        setBusy(true)
        try {
          await studio.removeWork(work.id).catch((error) => {
            if (!isAxiosError(error) || error.response?.status !== 404) {
              throw error
            }
          })
          onDelete(work.id)
          onClose()
          await client.invalidateQueries({ queryKey: [...studioKey, 'works'] })
        } catch (error) {
          toast.error(getServerErrorMessage(error, t('Could not delete work')))
        } finally {
          setBusy(false)
        }
      }}
    />
  )
}
