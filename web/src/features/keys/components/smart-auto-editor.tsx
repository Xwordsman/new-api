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
import { useMemo, useState } from 'react'
import { useFormContext, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { AutoStrategyPicker } from '@/components/auto-strategy'
import { sideDrawerSwitchItemClassName } from '@/components/drawer-layout'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Combobox } from '@/components/ui/combobox'
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { groupOptionSections } from '@/extensions/group-display/types'
import { toIntlLocale } from '@/i18n/languages'
import { parseAutoRatio } from '@/lib/auto-strategy'
import { formatNumber } from '@/lib/format'

import type { ApiKeyFormValues } from '../lib'
import type { TokenAutoGroupsConfig } from '../types'
import type { ApiKeyGroupOption } from './api-key-group-combobox'
import { AutoGroupOrderEditor } from './auto-group-order-editor'
import { GroupRatioBadge } from './auto-group-visuals'

type SmartConfig = NonNullable<TokenAutoGroupsConfig['smart']>

export function SmartAutoEditor({
  config,
  options,
  maxCount,
}: {
  config: SmartConfig
  options: ApiKeyGroupOption[]
  maxCount: number
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const form = useFormContext<ApiKeyFormValues>()
  const [selected, strategy, fallback, maxRatio, retry] = useWatch({
    control: form.control,
    name: [
      'auto_groups',
      'auto_strategy',
      'auto_fallback',
      'auto_max_ratio',
      'cross_group_retry',
    ],
  })
  const [category, setCategory] = useState('')
  const [model, setModel] = useState('')
  const sections = useMemo(() => groupOptionSections(options), [options])
  const models = useMemo(
    () =>
      [
        ...new Set(
          options.flatMap(({ value }) =>
            Object.keys(config.metrics[value] ?? {})
          )
        ),
      ]
        .filter(Boolean)
        .sort(),
    [config.metrics, options]
  )
  const visible =
    sections.find((section) => section.id === category)?.options ?? options
  const byName = new Map(options.map((option) => [option.value, option]))
  const available = visible.filter(
    ({ value }) => !model || config.metrics[value]?.[model]
  )
  const allSelected = available.every(({ value }) => selected.includes(value))
  const changeGroups = (groups: string[]) => {
    if (!groups.includes(fallback)) {
      form.setValue('auto_fallback', '', { shouldValidate: true })
    }
    form.setValue('auto_groups', groups, {
      shouldDirty: true,
      shouldValidate: true,
    })
  }
  const order = selected
    .flatMap((name) => {
      const option = byName.get(name)
      const ratio = parseAutoRatio(option?.ratio)
      const metrics = config.metrics[name]?.[model]
      if (
        !option ||
        ratio === null ||
        (maxRatio !== null && ratio > maxRatio) ||
        (model && !metrics)
      ) {
        return []
      }
      return [{ name, ratio, metrics }]
    })
    .sort((a, b) => {
      if (a.name === fallback || b.name === fallback) {
        return Number(a.name === fallback) - Number(b.name === fallback)
      }
      if (strategy === 'custom') return 0
      const cost = a.ratio - b.ratio
      const stability =
        (b.metrics?.stability ?? 0) - (a.metrics?.stability ?? 0)
      if (strategy === 'cost') return cost || stability
      if (strategy === 'speed') {
        const speed = (b.metrics?.speed ?? -1) - (a.metrics?.speed ?? -1)
        const latency =
          (a.metrics?.ttft ?? Number.MAX_VALUE) -
          (b.metrics?.ttft ?? Number.MAX_VALUE)
        return speed || latency || stability || cost
      }
      return stability || cost
    })
  const ratios = order.map((entry) => entry.ratio)
  return (
    <div className='grid min-w-0 gap-4'>
      <AutoStrategyPicker
        value={strategy}
        onChange={(value) =>
          form.setValue('auto_strategy', value, { shouldDirty: true })
        }
      />
      <FormField
        control={form.control}
        name='auto_groups'
        render={() => (
          <FormItem>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <FormLabel>
                {t('{{count}} / {{max}} groups selected', {
                  count: selected.length,
                  max: maxCount,
                })}
              </FormLabel>
              <Button
                type='button'
                size='sm'
                variant='ghost'
                disabled={
                  !available.length ||
                  (!allSelected && selected.length >= maxCount)
                }
                onClick={() => {
                  const names = available.map((option) => option.value)
                  changeGroups(
                    allSelected
                      ? selected.filter((name) => !names.includes(name))
                      : [...new Set([...selected, ...names])].slice(0, maxCount)
                  )
                }}
              >
                {allSelected && available.length
                  ? t('Deselect all')
                  : t('Select all')}
              </Button>
            </div>
            <div className='flex flex-wrap gap-2'>
              {sections.length > 1 && (
                <Combobox
                  className='min-w-32 flex-1'
                  aria-label={t('Category')}
                  options={[
                    { value: '', label: t('All categories') },
                    ...sections.map((section) => ({
                      value: section.id,
                      label: section.category?.name ?? t('Other'),
                    })),
                  ]}
                  value={category}
                  onValueChange={(value) => setCategory(value ?? '')}
                />
              )}
              {models.length > 0 && (
                <Combobox
                  className='min-w-40 flex-1'
                  aria-label={t('Preview model')}
                  options={[
                    { value: '', label: t('All models') },
                    ...models.map((value) => ({ value, label: value })),
                  ]}
                  value={model}
                  onValueChange={(value) => setModel(value ?? '')}
                />
              )}
            </div>
            <FormControl>
              <div
                role='group'
                className='max-h-64 divide-y overflow-y-auto rounded-lg border'
              >
                {visible.map((option) => {
                  const metrics = config.metrics[option.value]?.[model]
                  const checked = selected.includes(option.value)
                  return (
                    <Label
                      key={option.value}
                      className='flex min-w-0 items-center gap-3 p-3 has-disabled:opacity-50'
                    >
                      <Checkbox
                        aria-label={option.label}
                        checked={checked}
                        disabled={
                          !checked &&
                          (selected.length >= maxCount || (!!model && !metrics))
                        }
                        onCheckedChange={(next) =>
                          changeGroups(
                            next
                              ? [...selected, option.value]
                              : selected.filter(
                                  (group) => group !== option.value
                                )
                          )
                        }
                      />
                      <span className='grid min-w-0 flex-1 gap-1'>
                        <span className='truncate' title={option.desc}>
                          {option.label}
                        </span>
                        <span className='text-muted-foreground flex flex-wrap gap-x-3 text-xs font-normal tabular-nums'>
                          <span>
                            {t('Success rate')}{' '}
                            {metrics?.success == null
                              ? '—'
                              : `${formatNumber(metrics.success, locale)}%`}
                          </span>
                          <span>
                            {metrics?.speed == null
                              ? '—'
                              : formatNumber(metrics.speed, locale)}{' '}
                            tok/s
                          </span>
                          <span>
                            TTFT{' '}
                            {metrics?.ttft == null
                              ? '—'
                              : `${formatNumber(metrics.ttft * 1000, locale)} ms`}
                          </span>
                        </span>
                      </span>
                      <GroupRatioBadge
                        ratio={parseAutoRatio(option.ratio) ?? undefined}
                      />
                    </Label>
                  )
                })}
              </div>
            </FormControl>
            <FormMessage />
            <p className='text-muted-foreground text-xs'>
              {t(
                'Last {{hours}} hours. Routing uses statistics for the requested model.',
                { hours: config.window_hours }
              )}
            </p>
          </FormItem>
        )}
      />
      {strategy === 'custom' && selected.length > 1 && (
        <AutoGroupOrderEditor
          reorderOnly
          mode='custom'
          value={selected}
          options={options}
          globalOptions={[]}
          maxCount={maxCount}
          onChange={({ groups }) => changeGroups(groups)}
        />
      )}
      <div className='grid gap-3 sm:grid-cols-2'>
        {config.allow_fallback && (
          <FormField
            control={form.control}
            name='auto_fallback'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Final fallback')}</FormLabel>
                <FormControl>
                  <Combobox
                    aria-label={t('Final fallback')}
                    value={field.value}
                    onValueChange={(value) => field.onChange(value ?? '')}
                    options={[
                      { label: t('None'), value: '' },
                      ...selected.map((value) => ({
                        value,
                        label: byName.get(value)?.label ?? value,
                      })),
                    ]}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        )}
        <FormField
          control={form.control}
          name='auto_max_ratio'
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Maximum ratio')}</FormLabel>
              <FormControl>
                <Input
                  type='number'
                  min={0}
                  step='any'
                  placeholder={t('Unlimited')}
                  {...field}
                  value={field.value ?? ''}
                  onChange={(event) =>
                    field.onChange(
                      event.target.value === ''
                        ? null
                        : event.target.valueAsNumber
                    )
                  }
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>
      <div
        className='bg-muted/40 grid gap-1 rounded-lg p-3 text-sm'
        aria-live='polite'
      >
        <div className='flex flex-wrap justify-between gap-2 font-medium'>
          {t('Estimated order')}
          {ratios.length > 0 && (
            <span>
              {formatNumber(Math.min(...ratios), locale)}× –{' '}
              {formatNumber(Math.max(...ratios), locale)}×
            </span>
          )}
        </div>
        <p className='text-muted-foreground text-xs wrap-anywhere'>
          {order.length
            ? order
                .slice(0, retry ? config.attempts : 1)
                .map((entry) => entry.name)
                .join(' → ')
            : t('No eligible groups')}
        </p>
      </div>
      {config.sticky && (
        <FormField
          control={form.control}
          name='auto_sticky'
          render={({ field }) => (
            <FormItem className={sideDrawerSwitchItemClassName()}>
              <FormLabel>{t('Session affinity')}</FormLabel>
              <FormControl>
                <Switch
                  checked={field.value}
                  onCheckedChange={field.onChange}
                />
              </FormControl>
            </FormItem>
          )}
        />
      )}
    </div>
  )
}
