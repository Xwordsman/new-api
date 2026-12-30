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
import { useQuery } from '@tanstack/react-query'
import { Sparkles } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DateTimePicker } from '@/components/datetime-picker'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { SettingsCard } from '@/features/system-settings/components/settings-card'
import {
  SettingsFormGrid,
  SettingsSwitchField,
} from '@/features/system-settings/components/settings-form-layout'
import { useUpdateOption } from '@/features/system-settings/hooks/use-update-option'
import { statusQueryOptions } from '@/lib/status-query'
import { beijingDate, beijingEpoch } from '@/lib/time'

import {
  celebrationYear,
  useNewYearTheme,
  type NewYearSchedule,
} from './context'
import { NewYearBadge } from './theme'

function defaultSchedule(): NewYearSchedule {
  const now = new Date()
  let year = now.getUTCFullYear()
  if (now.getTime() >= beijingEpoch(new Date(year, 0, 8)) * 1000) year++
  return {
    enabled: false,
    starts_at: beijingEpoch(new Date(year - 1, 11, 31)),
    ends_at: beijingEpoch(new Date(year, 0, 8)),
  }
}

export function NewYearThemeSettingsPage() {
  const { t } = useTranslation()
  const query = useQuery(statusQueryOptions)
  const [defaults] = useState(defaultSchedule)
  const schedule = query.data?.new_year_theme as
    | NewYearSchedule
    | null
    | undefined
  return (
    <SectionPageLayout>
      <SectionPageLayout.Title
        icon={Sparkles}
        eyebrow='NEW YEAR'
        description={t(
          'The homepage, sign-in pages and console return to their usual appearance when the theme ends.'
        )}
      >
        {t('New Year theme')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Content>
        {query.isPending && <LoadingState />}
        {!query.isPending && (query.isError || !query.data) && (
          <ErrorState onRetry={() => void query.refetch()} />
        )}
        {query.isSuccess && query.data && (
          <ScheduleEditor
            key={JSON.stringify(schedule)}
            saved={schedule ?? defaults}
          />
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

function ScheduleEditor({ saved }: { saved: NewYearSchedule }) {
  const { t } = useTranslation()
  const { available, expired } = useNewYearTheme()
  const [draft, setDraft] = useState(saved)
  const update = useUpdateOption()
  const invalid = !draft.starts_at || draft.ends_at <= draft.starts_at
  const changed =
    draft.enabled !== saved.enabled ||
    draft.starts_at !== saved.starts_at ||
    draft.ends_at !== saved.ends_at
  let status = t('Disabled')
  if (saved.enabled) {
    status = expired ? t('Expired') : t('Scheduled')
    if (available) status = t('Active')
  }
  return (
    <SettingsCard className='w-full max-w-4xl' title={t('Time range')}>
      <div className='grid gap-5'>
        <div
          className='new-year-preview'
          aria-label={t('Preview')}
          role='group'
        >
          <NewYearBadge year={celebrationYear(draft.starts_at)} />
        </div>
        <SettingsSwitchField
          controlId='new-year-enabled'
          label={t('Enable New Year theme')}
          checked={draft.enabled}
          disabled={update.isPending}
          onCheckedChange={(enabled) => setDraft({ ...draft, enabled })}
        />
        <SettingsFormGrid>
          {(['starts_at', 'ends_at'] as const).map((key) => {
            const label = key === 'starts_at' ? t('Start Time') : t('End Time')
            return (
              <div key={key} className='grid min-w-0 gap-2'>
                <Label htmlFor={key}>
                  {label} · {t('Beijing time')}
                </Label>
                <DateTimePicker
                  id={key}
                  aria-label={label}
                  disabled={update.isPending}
                  value={beijingDate(draft[key])}
                  onChange={(date) =>
                    setDraft({ ...draft, [key]: beijingEpoch(date) })
                  }
                />
              </div>
            )
          })}
        </SettingsFormGrid>
        {invalid && (
          <p role='alert' className='text-destructive text-sm'>
            {t('End time must be after start time')}
          </p>
        )}
        <div className='flex items-center justify-between gap-3 border-t pt-5'>
          <Badge variant={available ? 'default' : 'secondary'}>{status}</Badge>
          <Button
            disabled={invalid || !changed || update.isPending}
            onClick={() =>
              update.mutate({
                key: 'NewYearTheme',
                value: JSON.stringify(draft),
              })
            }
          >
            {update.isPending ? t('Saving...') : t('Save changes')}
          </Button>
        </div>
      </div>
    </SettingsCard>
  )
}
