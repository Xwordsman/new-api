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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { z } from 'zod'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'

import { adjustDrawChances, DRAW_QUERY_KEY } from '../api'
import { chanceAdjustmentSchema } from '../lib/schema'

export function ChanceAdjustmentDialog(props: {
  userId?: number
  onClose: () => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [key] = useState(() => crypto.randomUUID())
  const form = useForm<z.infer<typeof chanceAdjustmentSchema>>({
    resolver: zodResolver(chanceAdjustmentSchema),
    defaultValues: { user_id: props.userId ?? 0, delta: 1, reason: '' },
  })
  const update = useMutation({
    mutationFn: adjustDrawChances,
    retry: false,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: DRAW_QUERY_KEY })
      toast.success(t('Draw chances updated'))
      props.onClose()
    },
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !update.isPending) props.onClose()
      }}
      title={t('Adjust draw chances')}
      description={t(
        'Enter a positive number to add chances or a negative number to remove unused chances. Every adjustment requires a reason and is recorded.'
      )}
    >
      <Form {...form}>
        <form
          className='space-y-4'
          onSubmit={form.handleSubmit((input) =>
            update.mutate(update.variables ?? { ...input, request_key: key })
          )}
        >
          <fieldset
            disabled={update.isPending || !!update.variables}
            className='space-y-4'
          >
            <FormField
              control={form.control}
              name='user_id'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('User ID')}</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      type='number'
                      min={1}
                      onChange={(e) => field.onChange(e.target.valueAsNumber)}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='delta'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Chance change')}</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      type='number'
                      min={-1_000_000}
                      max={1_000_000}
                      step={1}
                      onChange={(e) => field.onChange(e.target.valueAsNumber)}
                    />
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
                    <Input {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </fieldset>
          <Button type='submit' disabled={update.isPending}>
            {t(update.isError ? 'Retry' : 'Confirm')}
          </Button>
        </form>
      </Form>
    </Dialog>
  )
}
