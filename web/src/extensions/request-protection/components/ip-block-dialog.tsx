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
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ErrorState } from '@/components/error-state'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { changeIPBlacklist, getIPBlacklist } from '../api'
import { ipBlockSchema, lines, type IPBlockForm } from '../lib/schema'

export function IPBlockDialog(props: {
  initialIP?: string
  remove?: { address: string; revision: number }
  onClose: () => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const { remove, onClose } = props
  const list = useQuery({
    queryKey: ['request-protection', 'ip-blacklist'],
    queryFn: getIPBlacklist,
    enabled: !remove,
  })
  const form = useForm<IPBlockForm>({
    resolver: zodResolver(ipBlockSchema),
    defaultValues: {
      addresses: props.initialIP ?? '',
      duration: '24h',
      reason: '',
    },
  })
  const save = useMutation({
    mutationFn: changeIPBlacklist,
    onSuccess: async (data) => {
      // A refresh started before the edit can otherwise replace the saved list.
      await client.cancelQueries({
        queryKey: ['request-protection', 'ip-blacklist'],
      })
      client.setQueryData(['request-protection', 'ip-blacklist'], data)
      void client.invalidateQueries({
        queryKey: ['request-protection', 'audit'],
      })
      toast.success(remove ? t('IP unblocked') : t('IP blocked'))
      onClose()
    },
    onError: (error) => {
      void client.invalidateQueries({
        queryKey: ['request-protection', 'ip-blacklist'],
      })
      if (remove) {
        toast.error(getServerErrorMessage(error))
        onClose()
        return
      }
      form.setError('addresses', { message: getServerErrorMessage(error) })
    },
  })
  const submit = form.handleSubmit((input) => {
    if (!list.data) return
    save.mutate({
      action: 'block',
      addresses: lines(input.addresses),
      duration: input.duration,
      reason: input.reason,
      revision: list.data.revision,
    })
  })
  return (
    <ConfirmDialog
      open
      title={remove ? t('Unblock IP') : t('Block IP')}
      desc={
        remove
          ? t('Remove {{address}} from the IP blacklist?', {
              address: remove.address,
            })
          : t(
              'IP blocks apply to the website, login and API, even for exempt users or when content checks are off.'
            )
      }
      confirmText={remove ? t('Remove') : t('Block')}
      className='data-[size=default]:sm:max-w-lg'
      destructive={!remove}
      isLoading={save.isPending}
      disabled={!remove && (!list.data || list.isError)}
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose()
      }}
      handleConfirm={() => {
        if (remove) {
          save.mutate({
            action: 'unblock',
            addresses: [remove.address],
            revision: remove.revision,
          })
          return
        }
        void submit()
      }}
    >
      {!remove && (
        <Form {...form}>
          <div className='space-y-4'>
            {list.isError && <ErrorState onRetry={() => void list.refetch()} />}
            <FormField
              control={form.control}
              name='addresses'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('IP addresses or CIDR ranges')}</FormLabel>
                  <FormControl>
                    <Textarea
                      {...field}
                      rows={4}
                      className='font-mono'
                      placeholder={'192.0.2.12\n2001:db8::/48'}
                      spellCheck={false}
                      disabled={save.isPending}
                    />
                  </FormControl>
                  <FormDescription>
                    {t(
                      'One per line, up to 100. Existing entries keep their expiry.'
                    )}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='duration'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Block duration')}</FormLabel>
                  <FormControl>
                    <NativeSelect
                      {...field}
                      className='w-full'
                      disabled={save.isPending}
                    >
                      <NativeSelectOption value='1h'>
                        {t('1 hour')}
                      </NativeSelectOption>
                      <NativeSelectOption value='24h'>
                        {t('{{count}} hours', { count: 24 })}
                      </NativeSelectOption>
                      <NativeSelectOption value='7d'>
                        {t('{{count}} days', { count: 7 })}
                      </NativeSelectOption>
                      <NativeSelectOption value='permanent'>
                        {t('Never expires')}
                      </NativeSelectOption>
                    </NativeSelect>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='reason'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Reason')}</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      maxLength={120}
                      placeholder={t('Optional')}
                      disabled={save.isPending}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        </Form>
      )}
    </ConfirmDialog>
  )
}
