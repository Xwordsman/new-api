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
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { TagInput } from '@/components/tag-input'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Combobox } from '@/components/ui/combobox'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { SettingsSwitchField } from '@/features/system-settings/components/settings-form-layout'

import { serviceTierSchema, type ServiceTierRule } from './schema'

export function ServiceTiers({
  groups,
  rules,
  disabled,
  onChange,
}: {
  groups: string[]
  rules: ServiceTierRule[]
  disabled: boolean
  onChange: (rules: ServiceTierRule[]) => void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [selected, setSelected] = useState<string | null>(null)
  const group = selected && groups.includes(selected) ? selected : null
  const rule = rules.find((item) => item.group === group)

  function update(patch: Partial<ServiceTierRule>) {
    if (!group) return
    const result = serviceTierSchema.safeParse({
      group,
      free_fast: false,
      free_ultrafast: false,
      ultrafast_models: [],
      standard_models: [],
      ...rule,
      ...patch,
    })
    if (!result.success) {
      toast.error(t('Enter an exact gpt- model ID in only one list.'))
      return
    }
    onChange([...rules.filter((item) => item.group !== group), result.data])
  }

  return (
    <Card className='min-w-0 shadow-none'>
      <CardHeader className='gap-2 border-b'>
        <CardTitle>{t('GPT acceleration')}</CardTitle>
        <CardDescription>
          {t(
            'All groups forward client-selected Fast and UltraFast by default. Confirmed acceleration uses the model’s tier multiplier and the group rate.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-5'>
        <div className='grid gap-4 md:grid-cols-2'>
          <Field>
            <FieldLabel htmlFor={id}>{t('Billing group')}</FieldLabel>
            <Combobox
              id={id}
              aria-label={t('Billing group')}
              className='w-full'
              placeholder={t('Select a group')}
              options={groups.map((name) => ({ label: name, value: name }))}
              value={group}
              disabled={disabled}
              onValueChange={setSelected}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-mode`}>
              {t('Acceleration policy')}
            </FieldLabel>
            <NativeSelect
              id={`${id}-mode`}
              className='w-full'
              value={rule?.mode ?? 'default'}
              disabled={disabled || !group}
              onChange={(event) => {
                const mode = event.target.value
                if (mode === 'default') {
                  onChange(rules.filter((item) => item.group !== group))
                } else if (
                  mode === 'fast' ||
                  mode === 'ultrafast' ||
                  mode === 'client'
                ) {
                  update({ mode })
                }
              }}
            >
              <NativeSelectOption value='default'>
                {t('Default · Forward at model rates')}
              </NativeSelectOption>
              <NativeSelectOption value='client'>
                {t('Forward with custom rules')}
              </NativeSelectOption>
              <NativeSelectOption value='fast'>
                {t('Force Fast')}
              </NativeSelectOption>
              <NativeSelectOption value='ultrafast'>
                {t('Force UltraFast')}
              </NativeSelectOption>
            </NativeSelect>
          </Field>
        </div>
        {rule && (
          <div key={group} className='space-y-5'>
            <div className='grid gap-4 md:grid-cols-2'>
              <Field>
                <FieldLabel htmlFor={`${id}-uf`}>
                  {t('UltraFast models')}
                </FieldLabel>
                <TagInput
                  id={`${id}-uf`}
                  value={rule.ultrafast_models}
                  disabled={disabled}
                  placeholder={t('Enter a model ID and press Enter')}
                  onChange={(models) => update({ ultrafast_models: models })}
                />
                <FieldDescription>
                  {rule.mode === 'client' && !rule.ultrafast_models.length
                    ? t(
                        'An empty list uses the default. To restrict UltraFast to specific models, add their IDs.'
                      )
                    : t(
                        'Other GPT models fall back to Fast and use the Fast fee setting.'
                      )}
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-standard`}>
                  {t('Standard-only models')}
                </FieldLabel>
                <TagInput
                  id={`${id}-standard`}
                  value={rule.standard_models}
                  disabled={disabled}
                  placeholder={t('Enter a model ID and press Enter')}
                  onChange={(models) => update({ standard_models: models })}
                />
                <FieldDescription>
                  {t(
                    'Skip acceleration for models that also lack Fast support.'
                  )}
                </FieldDescription>
              </Field>
            </div>
            <div className='border-t pt-2'>
              <div className='grid gap-x-4 md:grid-cols-2'>
                <SettingsSwitchField
                  controlId={`${id}-charge-fast`}
                  checked={!rule.free_fast}
                  disabled={disabled}
                  label={t('Charge for Fast')}
                  onCheckedChange={(checked) => update({ free_fast: !checked })}
                />
                <SettingsSwitchField
                  controlId={`${id}-charge-uf`}
                  checked={!rule.free_ultrafast}
                  disabled={disabled}
                  label={t('Charge for UltraFast')}
                  onCheckedChange={(checked) =>
                    update({ free_ultrafast: !checked })
                  }
                />
              </div>
              <p className='text-muted-foreground text-sm'>
                {t(
                  'Apply the model’s tier multiplier only when the upstream confirms acceleration. Turn it off to charge the base rate.'
                )}
              </p>
            </div>
          </div>
        )}
        {(!rule ||
          (rule.mode === 'client' && !rule.ultrafast_models.length)) && (
          <p className='text-muted-foreground text-sm'>
            {t(
              'By default, gpt-6.3-astra uses Fast when UltraFast is requested.'
            )}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
