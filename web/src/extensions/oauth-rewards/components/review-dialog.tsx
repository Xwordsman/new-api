import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Textarea } from '@/components/ui/textarea'

import { REWARD_QUERY_KEY, reviewReward } from '../api'
import { rewardReviewSchema } from '../lib/schema'
import type { RewardRecord } from '../types'

export function RewardReviewDialog(props: {
  record: RewardRecord
  approve: boolean
  onClose: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const form = useForm<{ reason: string }>({
    resolver: zodResolver(rewardReviewSchema),
    defaultValues: { reason: '' },
  })
  const mutation = useMutation({
    mutationFn: (values: { reason: string }) =>
      reviewReward({
        ...values,
        user_id: props.record.user_id,
        approve: props.approve,
      }),
    onSuccess: async () => {
      props.onClose()
      await queryClient.invalidateQueries({
        queryKey: [...REWARD_QUERY_KEY, 'records'],
      })
      toast.success(t('Signup reward reviewed'))
    },
  })
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open && !mutation.isPending) props.onClose()
      }}
      title={
        props.approve ? t('Approve signup reward') : t('Reject signup reward')
      }
      desc={t(
        'Review the {{amount}} USD signup reward for user #{{id}} from {{provider}}. Approval credits this saved amount once; rejection issues no credit.',
        {
          id: props.record.user_id,
          provider: props.record.provider_name,
          amount: props.record.amount_usd,
        }
      )}
      confirmText={props.approve ? t('Approve and credit') : t('Reject')}
      destructive={!props.approve}
      isLoading={mutation.isPending}
      handleConfirm={form.handleSubmit((values) => mutation.mutate(values))}
    >
      <Form {...form}>
        <form onSubmit={form.handleSubmit((values) => mutation.mutate(values))}>
          <FormField
            control={form.control}
            name='reason'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Review reason')}</FormLabel>
                <FormControl>
                  <Textarea
                    {...field}
                    maxLength={500}
                    disabled={mutation.isPending}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </form>
      </Form>
    </ConfirmDialog>
  )
}
