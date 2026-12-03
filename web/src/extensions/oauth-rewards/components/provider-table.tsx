import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { StaticDataTable } from '@/components/data-table'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { TableCell, TableRow } from '@/components/ui/table'

import { REWARD_QUERY_KEY, saveRewardSetting } from '../api'
import { rewardSettingSchema, type RewardSettingValues } from '../lib/schema'
import type { RewardProvider } from '../types'

function ProviderRewardRow(props: { provider: RewardProvider }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const form = useForm<RewardSettingValues>({
    resolver: zodResolver(rewardSettingSchema),
    defaultValues: {
      enabled: props.provider.enabled,
      amount_usd: props.provider.amount_usd,
    },
  })
  const mutation = useMutation({
    mutationFn: (values: RewardSettingValues) =>
      saveRewardSetting({
        ...values,
        provider_key: props.provider.provider_key,
        revision: props.provider.revision,
      }),
    onSuccess: async (setting) => {
      form.reset({ enabled: setting.enabled, amount_usd: setting.amount_usd })
      await queryClient.invalidateQueries({
        queryKey: [...REWARD_QUERY_KEY, 'providers'],
      })
      toast.success(t('Saved successfully'))
    },
  })
  const disabled = !props.provider.signup_supported || mutation.isPending
  return (
    <Form {...form}>
      <TableRow>
        <TableCell>
          <div className='font-medium'>{props.provider.name}</div>
          <div className='text-muted-foreground text-xs'>
            {props.provider.slug}
          </div>
        </TableCell>
        <TableCell>
          <Badge
            variant={props.provider.login_enabled ? 'secondary' : 'outline'}
          >
            {props.provider.login_enabled ? t('Enabled') : t('Disabled')}
          </Badge>
          {!props.provider.signup_supported && (
            <p className='text-muted-foreground mt-1 text-xs'>
              {t('Login only; signup is unavailable')}
            </p>
          )}
        </TableCell>
        <TableCell>
          <FormField
            control={form.control}
            name='enabled'
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    disabled={disabled}
                    aria-label={t('Enable reward for {{provider}}', {
                      provider: props.provider.name,
                    })}
                  />
                </FormControl>
              </FormItem>
            )}
          />
        </TableCell>
        <TableCell>
          <FormField
            control={form.control}
            name='amount_usd'
            render={({ field }) => (
              <FormItem>
                <FormControl>
                  <Input
                    {...field}
                    inputMode='decimal'
                    className='w-36'
                    maxLength={12}
                    disabled={disabled}
                    aria-label={t('Reward for {{provider}} (USD)', {
                      provider: props.provider.name,
                    })}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </TableCell>
        <TableCell className='text-right'>
          <Button
            size='sm'
            variant='outline'
            disabled={disabled || !form.formState.isDirty}
            onClick={form.handleSubmit((values) => mutation.mutate(values))}
          >
            {mutation.isPending ? t('Saving...') : t('Save')}
          </Button>
        </TableCell>
      </TableRow>
    </Form>
  )
}

export function ProviderTable(props: { providers: RewardProvider[] }) {
  const { t } = useTranslation()
  return (
    <StaticDataTable
      tableClassName='min-w-[720px]'
      columns={[
        { id: 'provider', header: t('Third-party login') },
        { id: 'login', header: t('Login status') },
        { id: 'enabled', header: t('Signup reward') },
        { id: 'amount', header: t('Reward amount (USD)') },
        { id: 'actions', header: t('Actions'), className: 'text-right' },
      ]}
      data={props.providers}
      getRowKey={(provider) => `${provider.provider_key}:${provider.revision}`}
      renderRow={(provider) => <ProviderRewardRow provider={provider} />}
    />
  )
}
