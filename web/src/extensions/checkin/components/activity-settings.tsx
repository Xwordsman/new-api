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
import { useFormContext, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'

import type { CheckinSettingsValues } from '../lib/schema'

export function ActivitySettings({
  saving,
  quotaPerUnit,
}: {
  saving: boolean
  quotaPerUnit: number
}) {
  const { t } = useTranslation()
  const form = useFormContext<CheckinSettingsValues>()
  const activity = useWatch({ control: form.control, name: 'activity' })
  const modes = [
    { value: 'any', label: t('Meet either requirement') },
    { value: 'all', label: t('Meet both requirements') },
  ]
  const options = [
    {
      name: 'activity.requests',
      selected: activity.requests,
      label: t('Daily valid requests'),
      fields: [
        {
          name: 'activity.min_requests',
          label: t('Minimum requests per day'),
          min: 1,
          step: 1,
        },
        {
          name: 'activity.min_request_usd',
          label: t('Minimum spend per counted request (USD)'),
          min: 0,
          step: 1 / quotaPerUnit,
        },
      ],
    },
    {
      name: 'activity.spend',
      selected: activity.spend,
      label: t('Daily eligible spend'),
      fields: [
        {
          name: 'activity.min_spend_usd',
          label: t('Minimum daily spend (USD)'),
          min: 1 / quotaPerUnit,
          step: 1 / quotaPerUnit,
        },
      ],
    },
  ] as const

  // Keep edits when changing modes. Restore only unfinished numeric fields so
  // hidden validation errors cannot block saving a different requirement.
  function restoreInvalidFields(option: (typeof options)[number]) {
    for (const item of option.fields) {
      const value = form.getValues(item.name)
      if (
        !Number.isFinite(value) ||
        value < item.min ||
        value > 1_000_000 ||
        (item.name === 'activity.min_requests' && !Number.isInteger(value))
      ) {
        form.resetField(item.name)
      }
    }
  }

  return (
    <Card data-card-hover='false'>
      <CardHeader>
        <CardTitle>{t('Daily activity requirements')}</CardTitle>
      </CardHeader>
      <CardContent className='space-y-4'>
        <FormField
          control={form.control}
          name='activity.enabled'
          render={({ field }) => (
            <FormItem className='flex items-center justify-between gap-4'>
              <div className='space-y-1'>
                <FormLabel>
                  {t('Require daily activity for check-in')}
                </FormLabel>
                <FormDescription>
                  {t(
                    'Activity resets at midnight in the check-in time zone. Recharge requirements still apply.'
                  )}
                </FormDescription>
              </div>
              <FormControl>
                <Switch
                  checked={field.value}
                  disabled={saving}
                  onCheckedChange={(enabled) => {
                    if (!enabled) {
                      options.forEach(restoreInvalidFields)
                      form.clearErrors('activity')
                    }
                    if (!activity.requests && !activity.spend) {
                      form.setValue('activity.requests', true)
                    }
                    field.onChange(enabled)
                  }}
                />
              </FormControl>
            </FormItem>
          )}
        />
        {activity.enabled && (
          <>
            <div className='grid gap-4 md:grid-cols-2'>
              {options.map((option) => (
                <div
                  key={option.name}
                  className='space-y-4 rounded-lg border p-4'
                >
                  <FormField
                    control={form.control}
                    name={option.name}
                    render={({ field }) => (
                      <FormItem>
                        <div className='flex items-center gap-2'>
                          <FormControl>
                            <Checkbox
                              checked={field.value}
                              disabled={saving}
                              onCheckedChange={(selected) => {
                                field.onChange(selected)
                                if (selected) {
                                  form.clearErrors('activity.requests')
                                } else {
                                  restoreInvalidFields(option)
                                }
                              }}
                            />
                          </FormControl>
                          <FormLabel>{option.label}</FormLabel>
                        </div>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  {option.fields.map((item) => (
                    <FormField
                      key={item.name}
                      control={form.control}
                      name={item.name}
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{item.label}</FormLabel>
                          <FormControl>
                            <Input
                              {...field}
                              type='number'
                              min={item.min}
                              max={1_000_000}
                              step={item.step}
                              value={
                                Number.isNaN(field.value) ? '' : field.value
                              }
                              disabled={saving || !option.selected}
                              required
                              onChange={(event) =>
                                field.onChange(event.target.valueAsNumber)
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
            {activity.requests && activity.spend && (
              <FormField
                control={form.control}
                name='activity.require_both'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t('When both requirements are selected')}
                    </FormLabel>
                    <Select
                      items={modes}
                      value={field.value ? 'all' : 'any'}
                      onValueChange={(value) => field.onChange(value === 'all')}
                      disabled={saving}
                    >
                      <FormControl>
                        <SelectTrigger className='w-full md:w-1/2'>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {modes.map((mode) => (
                          <SelectItem key={mode.value} value={mode.value}>
                            {mode.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormItem>
                )}
              />
            )}
            <p className='text-muted-foreground text-sm'>
              {t(
                'Only successful API requests with a net wallet charge count. The per-request minimum only applies to the request count.'
              )}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
