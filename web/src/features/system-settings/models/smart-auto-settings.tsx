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
import { useTranslation } from 'react-i18next'

import { AutoStrategyPicker } from '@/components/auto-strategy'
import { MultiSelect } from '@/components/multi-select'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'

import {
  parseSmartAuto,
  smartAutoLimits,
  validSmartAuto,
} from './smart-auto-settings-model'

export function SmartAutoSettings(props: {
  value: string
  groups: string[]
  onChange: (value: string) => void
}) {
  const { t } = useTranslation()
  const draft = parseSmartAuto(props.value)
  if (!draft) {
    return (
      <p role='alert' className='text-destructive text-sm'>
        {t('Invalid smart Auto settings')}
      </p>
    )
  }
  const update = (changes: Partial<typeof draft>) =>
    props.onChange(JSON.stringify({ ...draft, ...changes }, null, 2))
  const fields = [
    ['refresh_minutes', t('Refresh interval (minutes)')],
    ['window_hours', t('Statistics window (hours)')],
    ['attempts', t('Maximum attempts')],
  ] as const
  const switches = [
    ['allow_fallback', t('Allow final fallback')],
    ['sticky', t('Session affinity')],
    ['log_routes', t('Log routing decisions')],
  ] as const
  return (
    <Card className='min-w-0 shadow-none'>
      <CardHeader className='flex items-center justify-between border-b'>
        <CardTitle>{t('Smart Auto')}</CardTitle>
        <Switch
          aria-label={t('Smart Auto')}
          checked={draft.enabled}
          onCheckedChange={(enabled) => update({ enabled })}
        />
      </CardHeader>
      <CardContent className='grid gap-5'>
        <div className='grid gap-2'>
          <Label>{t('Candidate groups')}</Label>
          <MultiSelect
            aria-label={t('Candidate groups')}
            options={props.groups.map((value) => ({ value, label: value }))}
            selected={draft.groups}
            onChange={(groups) => update({ groups })}
            maxVisibleChips={8}
          />
          {draft.enabled && !draft.groups.length && (
            <p className='text-destructive text-sm' role='alert'>
              {t('Select at least one group')}
            </p>
          )}
        </div>
        <AutoStrategyPicker
          value={draft.strategy}
          onChange={(strategy) => update({ strategy })}
        />
        <div className='grid gap-4 sm:grid-cols-3'>
          {fields.map(([key, label]) => (
            <Label key={key} className='grid gap-2'>
              {label}
              <Input
                type='number'
                min={1}
                max={smartAutoLimits[key]}
                step={1}
                value={draft[key] ?? ''}
                aria-invalid={
                  !draft[key] ||
                  !Number.isInteger(draft[key]) ||
                  draft[key] < 1 ||
                  draft[key] > smartAutoLimits[key]
                }
                onChange={(event) =>
                  update({ [key]: event.target.valueAsNumber })
                }
              />
            </Label>
          ))}
        </div>
        <div className='grid gap-4 sm:grid-cols-3'>
          {switches.map(([key, label]) => (
            <Label key={key}>
              <Switch
                checked={draft[key]}
                onCheckedChange={(checked) => update({ [key]: checked })}
              />
              {label}
            </Label>
          ))}
        </div>
        {((!validSmartAuto(props.value) && !!draft.groups.length) ||
          draft.groups.some((group) => !props.groups.includes(group))) && (
          <p className='text-destructive text-sm' role='alert'>
            {t('Invalid smart Auto settings')}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
