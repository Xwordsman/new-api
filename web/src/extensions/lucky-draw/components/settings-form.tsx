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
import { ArrowDown, ArrowUp, Plus, Save, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useFieldArray, useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { useSystemConfig } from '@/hooks/use-system-config'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { STATUS_QUERY_KEY } from '@/lib/status-query'

import { DRAW_QUERY_KEY, saveDrawSettings } from '../api'
import { drawSettingsSchema } from '../lib/schema'
import type { DrawSettings, DrawSummary } from '../types'

export function DrawSettingsForm(props: {
  settings: DrawSettings
  summary?: DrawSummary
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { currency } = useSystemConfig()
  const unit = currency.quotaPerUnit
  const client = useQueryClient()
  const [discardOpen, setDiscardOpen] = useState(false)
  const form = useForm<DrawSettings>({
    resolver: zodResolver(drawSettingsSchema),
    defaultValues: props.settings,
  })
  const dirty = form.formState.isDirty
  useEffect(() => {
    if (!dirty) form.reset(props.settings)
  }, [props.settings, dirty, form])
  const prizes = useWatch({ control: form.control, name: 'prizes' })
  const values = useWatch({ control: form.control })
  const fields = useFieldArray({ control: form.control, name: 'prizes' })
  const probability = prizes.reduce((sum, p) => sum + p.weight, 0)
  // Divide before multiplication so safe wallet integers are never multiplied
  // by a million in JavaScript. This is an estimate, not settlement arithmetic.
  const expected = prizes.reduce(
    (sum, p) => sum + (p.quota / 1_000_000) * p.weight,
    0
  )
  const largest = Math.max(
    ...prizes.filter((p) => p.weight > 0).map((p) => p.quota),
    0
  )
  const tooSmall = [
    values.daily_budget_quota,
    values.total_budget_quota,
    values.user_cap_quota,
  ].some((v) => v !== undefined && v > 0 && v < largest)
  const save = useMutation({
    mutationFn: saveDrawSettings,
    onSuccess: (s) => {
      form.reset(s)
      client.setQueryData([...DRAW_QUERY_KEY, 'settings'], s)
      void client.invalidateQueries({ queryKey: DRAW_QUERY_KEY })
      void client.invalidateQueries({ queryKey: STATUS_QUERY_KEY })
      toast.success(t('Lucky draw settings saved'))
    },
  })
  const numberFields = [
    {
      name: 'daily_budget_quota',
      label: 'Daily prize budget',
      money: true,
      min: 0,
    },
    {
      name: 'total_budget_quota',
      label: 'Total prize budget',
      money: true,
      min: 0,
    },
    {
      name: 'user_cap_quota',
      label: 'Per-user reward cap',
      money: true,
      min: 0,
    },
  ] as const
  const spend = values.recharge_mode === 'spend'
  const switches = [
    { name: 'enabled', label: 'Enable lucky draw' },
    { name: 'include_subscriptions', label: 'Include subscription payments' },
    {
      name: 'follow_registration_risk',
      label: 'Follow registration risk review',
    },
    { name: 'require_turnstile', label: 'Require human verification' },
    { name: 'show_winners', label: 'Show masked recent winners' },
  ] as const
  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit((s) => save.mutate(s))}
        className='space-y-5'
      >
        <fieldset disabled={save.isPending} className='min-w-0 space-y-5'>
          <Card data-card-hover='false'>
            <CardHeader>
              <CardTitle>{t('Draw chances')}</CardTitle>
            </CardHeader>
            <CardContent className='space-y-5'>
              <div className='grid gap-4 md:grid-cols-2 xl:grid-cols-3'>
                {switches
                  .filter((s) => !spend || s.name !== 'include_subscriptions')
                  .map((s) => (
                    <FormField
                      key={s.name}
                      control={form.control}
                      name={s.name}
                      render={({ field }) => (
                        <FormItem className='flex items-center justify-between gap-3 rounded-md border p-3'>
                          <FormLabel>{t(s.label)}</FormLabel>
                          <FormControl>
                            <Switch
                              checked={field.value}
                              onCheckedChange={field.onChange}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  ))}
              </div>
              <div className='grid gap-5 sm:grid-cols-2 xl:grid-cols-3'>
                <FormField
                  control={form.control}
                  name='recharge_mode'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('How to earn chances')}</FormLabel>
                      <FormControl>
                        <NativeSelect {...field} className='w-full'>
                          <NativeSelectOption value='spend'>
                            {t('Spend new recharge funds')}
                          </NativeSelectOption>
                          <NativeSelectOption value='lifetime'>
                            {t('Recharge')}
                          </NativeSelectOption>
                        </NativeSelect>
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name='threshold_amount'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {spend
                          ? t('Eligible spend per chance')
                          : t('Recharge amount per chance')}
                      </FormLabel>
                      <FormControl>
                        <Input {...field} inputMode='decimal' />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name='currency'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Payment currency')}</FormLabel>
                      <FormControl>
                        <NativeSelect {...field} className='w-full'>
                          <NativeSelectOption value='CNY'>
                            CNY
                          </NativeSelectOption>
                          <NativeSelectOption value='USD'>
                            USD
                          </NativeSelectOption>
                        </NativeSelect>
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                {numberFields.map((s) => (
                  <FormField
                    key={s.name}
                    control={form.control}
                    name={s.name}
                    render={({ field }) => {
                      const money = 'money' in s && s.money
                      return (
                        <FormItem>
                          <FormLabel>
                            {t(s.label)}
                            {money && ' (USD)'}
                          </FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              type='number'
                              min={s.min}
                              step={money ? 1 / unit : 1}
                              value={money ? field.value / unit : field.value}
                              onChange={(e) =>
                                field.onChange(
                                  money
                                    ? Math.round(e.target.valueAsNumber * unit)
                                    : e.target.valueAsNumber
                                )
                              }
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )
                    }}
                  />
                ))}
                <FormField
                  control={form.control}
                  name='timezone'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Budget reset time zone')}</FormLabel>
                      <FormControl>
                        <Input {...field} placeholder='Asia/Shanghai' />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name='allowed_groups'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Allowed groups (empty = all)')}</FormLabel>
                      <FormControl>
                        <Input {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                {(['starts_at', 'ends_at'] as const).map((name) => (
                  <FormField
                    key={name}
                    control={form.control}
                    name={name}
                    render={({ field }) => {
                      let value = ''
                      if (field.value) {
                        const date = new Date(field.value * 1000)
                        value = new Date(
                          date.getTime() - date.getTimezoneOffset() * 60_000
                        )
                          .toISOString()
                          .slice(0, 16)
                      }
                      return (
                        <FormItem>
                          <FormLabel>
                            {t(
                              name === 'starts_at'
                                ? 'Activity start (browser time)'
                                : 'Activity end (browser time)'
                            )}
                          </FormLabel>
                          <FormControl>
                            <Input
                              type='datetime-local'
                              name={field.name}
                              ref={field.ref}
                              onBlur={field.onBlur}
                              value={value}
                              onChange={(e) =>
                                field.onChange(
                                  e.target.value
                                    ? Math.floor(
                                        new Date(e.target.value).getTime() /
                                          1000
                                      )
                                    : 0
                                )
                              }
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )
                    }}
                  />
                ))}
              </div>
              <p className='text-muted-foreground text-sm'>
                {spend
                  ? t(
                      'Only successful API charges after a recharge count, up to the amount paid since 2026-12-17 00:00 (UTC+8). Previously credited orders are excluded.'
                    )
                  : t(
                      'Each full recharge threshold earns one chance. Partial payments accumulate, unused chances never expire, and sold codes use their sale amount. Gifts do not count.'
                    )}
              </p>
              <p className='text-muted-foreground text-sm'>
                {t(
                  'Only payments received while the activity is enabled count. Historical payments are excluded. Changing the threshold preserves earned chances and fractional progress.'
                )}
              </p>
              {tooSmall && (
                <p role='alert' className='text-destructive text-sm'>
                  {t(
                    'A configured limit is smaller than the largest prize. Drawing will remain paused.'
                  )}
                </p>
              )}
            </CardContent>
          </Card>
          <Card data-card-hover='false'>
            <CardHeader>
              <CardTitle>{t('Multi-draw bonuses')}</CardTitle>
            </CardHeader>
            <CardContent className='space-y-4'>
              <div className='grid gap-4 sm:grid-cols-2'>
                {(
                  [
                    { name: 'multi.enabled', label: 'Enable multi-draw' },
                    { name: 'multi.bonus_enabled', label: 'Enable bonus hits' },
                  ] as const
                ).map((s) => (
                  <FormField
                    key={s.name}
                    control={form.control}
                    name={s.name}
                    render={({ field }) => (
                      <FormItem className='flex items-center justify-between gap-3 rounded-md border p-3'>
                        <FormLabel>{t(s.label)}</FormLabel>
                        <FormControl>
                          <Switch
                            checked={field.value}
                            onCheckedChange={field.onChange}
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                ))}
                {(
                  [
                    {
                      name: 'multi.user_daily_quota',
                      label: 'Daily bonus cap per user',
                    },
                    {
                      name: 'multi.site_daily_quota',
                      label: 'Daily bonus cap for the site',
                    },
                  ] as const
                ).map((s) => (
                  <FormField
                    key={s.name}
                    control={form.control}
                    name={s.name}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t(s.label)} (USD)</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            type='number'
                            min={1 / unit}
                            step={1 / unit}
                            value={
                              Number.isFinite(field.value)
                                ? field.value / unit
                                : ''
                            }
                            onChange={(e) =>
                              field.onChange(
                                Math.round(e.target.valueAsNumber * unit)
                              )
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                ))}
              </div>
              <div className='grid gap-3 lg:grid-cols-3'>
                {props.settings.multi.tiers.map((tier, index) => (
                  <div
                    key={tier.count}
                    className='space-y-3 rounded-lg border p-4'
                  >
                    <FormField
                      control={form.control}
                      name={`multi.tiers.${index}.enabled`}
                      render={({ field }) => (
                        <FormItem className='flex items-center justify-between gap-3'>
                          <FormLabel>
                            {t('{{draws}} draws', {
                              draws: formatNumber(tier.count, locale),
                            })}
                          </FormLabel>
                          <FormControl>
                            <Switch
                              checked={field.value}
                              onCheckedChange={field.onChange}
                            />
                          </FormControl>
                        </FormItem>
                      )}
                    />
                    {(
                      [
                        {
                          name: 'weight',
                          label: 'Bonus probability (%)',
                          factor: 10_000,
                          max: 100,
                          min: 0,
                        },
                        {
                          name: 'bonus_quota',
                          label: 'Bonus amount (USD)',
                          factor: unit,
                          max: Number.MAX_SAFE_INTEGER / unit,
                          min: 1 / unit,
                        },
                      ] as const
                    ).map((s) => (
                      <FormField
                        key={s.name}
                        control={form.control}
                        name={`multi.tiers.${index}.${s.name}`}
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{t(s.label)}</FormLabel>
                            <FormControl>
                              <Input
                                {...field}
                                type='number'
                                min={s.min}
                                max={s.max}
                                step={1 / s.factor}
                                value={
                                  Number.isFinite(field.value)
                                    ? field.value / s.factor
                                    : ''
                                }
                                onChange={(e) =>
                                  field.onChange(
                                    Math.round(
                                      e.target.valueAsNumber * s.factor
                                    )
                                  )
                                }
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    ))}
                  </div>
                ))}
              </div>
              <p className='text-muted-foreground text-sm'>
                {t(
                  'Each eligible multi-draw can trigger one extra bonus. Once a limit is reached, only base prizes apply.'
                )}
              </p>
            </CardContent>
          </Card>
          <Card data-card-hover='false'>
            <CardHeader>
              <CardTitle>{t('Prize pool')}</CardTitle>
            </CardHeader>
            <CardContent className='space-y-5'>
              <div className='flex flex-wrap gap-4 text-sm'>
                <p
                  className={
                    probability === 1_000_000
                      ? 'text-primary'
                      : 'text-destructive'
                  }
                  role='status'
                >
                  {t('Total probability')}:{' '}
                  {new Intl.NumberFormat(locale, {
                    maximumFractionDigits: 4,
                  }).format(probability / 10000)}
                  %
                </p>
                <p>
                  {t('Expected reward per draw')}:{' '}
                  {formatQuotaWithCurrency(expected, {
                    locale,
                    abbreviate: false,
                    digitsSmall: 6,
                  })}
                </p>
              </div>
              <p className='text-muted-foreground text-sm'>
                {t(
                  'Every draw wins wallet credit. Probabilities must total 100%. Zero stock or budget means unlimited; insufficient stock or budget pauses drawing without consuming chances.'
                )}
              </p>
              {fields.fields.map((item, index) => (
                <div key={item.id} className='space-y-4 rounded-md border p-4'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <span className='text-muted-foreground text-sm'>
                      {t('Prize')} {index + 1} · ID: {prizes[index]?.id} ·{' '}
                      {t('Awarded')}:{' '}
                      {formatNumber(
                        props.summary?.stock.find(
                          (s) => s.prize_id === prizes[index]?.id
                        )?.awarded ?? 0,
                        locale
                      )}
                    </span>
                    <div className='flex gap-1'>
                      <Button
                        type='button'
                        size='icon'
                        variant='ghost'
                        aria-label={t('Move up')}
                        disabled={index === 0}
                        onClick={() => fields.swap(index, index - 1)}
                      >
                        <ArrowUp />
                      </Button>
                      <Button
                        type='button'
                        size='icon'
                        variant='ghost'
                        aria-label={t('Move down')}
                        disabled={index === fields.fields.length - 1}
                        onClick={() => fields.swap(index, index + 1)}
                      >
                        <ArrowDown />
                      </Button>
                      <Button
                        type='button'
                        size='icon'
                        variant='ghost'
                        aria-label={t('Remove prize')}
                        disabled={fields.fields.length <= 6}
                        onClick={() => fields.remove(index)}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                  <div className='grid gap-4 sm:grid-cols-2 xl:grid-cols-3'>
                    <FormField
                      control={form.control}
                      name={`prizes.${index}.name`}
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Prize name')}</FormLabel>
                          <FormControl>
                            <Input {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    {(
                      [
                        {
                          name: 'quota',
                          label: 'Reward',
                          factor: unit,
                          max: Number.MAX_SAFE_INTEGER / unit,
                        },
                        {
                          name: 'weight',
                          label: 'Probability (%)',
                          factor: 10000,
                          max: 100,
                        },
                        {
                          name: 'stock',
                          label: 'Stock (0 = unlimited)',
                          factor: 1,
                          max: 1e9,
                        },
                      ] as const
                    ).map((s) => (
                      <FormField
                        key={s.name}
                        control={form.control}
                        name={`prizes.${index}.${s.name}`}
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>
                              {t(s.label)}
                              {s.name === 'quota' && ' (USD)'}
                            </FormLabel>
                            <FormControl>
                              <Input
                                {...field}
                                type='number'
                                min={0}
                                max={s.max}
                                step={1 / s.factor}
                                value={field.value / s.factor}
                                onChange={(e) =>
                                  field.onChange(
                                    Math.round(
                                      e.target.valueAsNumber * s.factor
                                    )
                                  )
                                }
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    ))}
                    <FormField
                      control={form.control}
                      name={`prizes.${index}.color`}
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Prize color')}</FormLabel>
                          <FormControl>
                            <Input {...field} type='color' />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                </div>
              ))}
              {form.formState.errors.prizes?.message && (
                <p role='alert' className='text-destructive text-sm'>
                  {t(form.formState.errors.prizes.message)}
                </p>
              )}
              <Button
                type='button'
                variant='outline'
                disabled={fields.fields.length >= 8}
                onClick={() =>
                  fields.append({
                    id: crypto.randomUUID().replaceAll('-', ''),
                    name: t('New prize'),
                    kind: 'credit',
                    quota: Math.round(unit * 0.01),
                    weight: 0,
                    stock: 0,
                    color: '#0d9488',
                  })
                }
              >
                <Plus aria-hidden='true' />
                {t('Add prize')}
              </Button>
            </CardContent>
          </Card>
          <div className='flex flex-wrap items-center gap-3'>
            <Button type='submit' disabled={probability !== 1_000_000}>
              <Save aria-hidden='true' />
              {save.isPending ? t('Saving...') : t('Save settings')}
            </Button>
            <Button
              type='button'
              variant='outline'
              onClick={() => setDiscardOpen(true)}
            >
              {t('Discard changes')}
            </Button>
            {props.settings.version !== values.version && (
              <p className='text-destructive text-sm'>
                {t('Lucky draw settings changed. Reload before continuing.')}
              </p>
            )}
          </div>
        </fieldset>
        <ConfirmDialog
          open={discardOpen}
          onOpenChange={setDiscardOpen}
          title={t('Discard changes')}
          desc={t('Discard unsaved changes and load the latest settings?')}
          handleConfirm={() => {
            form.reset(props.settings)
            setDiscardOpen(false)
          }}
        />
      </form>
    </Form>
  )
}
