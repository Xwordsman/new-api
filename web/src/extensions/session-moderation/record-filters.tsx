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
import type { Table } from '@tanstack/react-table'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { CompactDateTimeRangePicker } from '@/features/usage-logs/components/compact-date-time-range-picker'
import {
  LogsFilterField,
  LogsFilterInput,
  LogsFilterToolbar,
} from '@/features/usage-logs/components/logs-filter-toolbar'

import type { RecordView, Settings } from './api'
import { useLabels } from './use-labels'

const categories = [
  'minors',
  'terrorism',
  'bio',
  'chemical',
  'attack',
  'fraud',
  'jailbreak',
  'theft',
  'violence',
  'hate',
  'harassment',
  'adult',
  'self_harm',
  'other',
]

export type RecordFilters = {
  username?: string
  user?: string
  request_id?: string
  category?: string
  severity?: string
  ai_review?: string
  scope?: string
  action?: string
  session?: string
  model?: string
  group_name?: string
  from?: number
  until?: number
  grouped?: boolean
  with_excerpt?: boolean
  active?: boolean
}

export function RecordFilterBar<T>(props: {
  table: Table<T>
  view: RecordView
  settings?: Settings
  applied: RecordFilters
  onApply: (filters: RecordFilters) => void
  isFetching: boolean
}) {
  const { t } = useTranslation()
  const { options } = useLabels()
  const [draft, setDraft] = useState<RecordFilters>(props.applied)
  const events = props.view === 'records' || props.view === 'upstream'
  const invalidRange =
    draft.from !== undefined &&
    draft.until !== undefined &&
    draft.from >= draft.until
  const search = (filters: RecordFilters) => {
    if (invalidRange) return
    const next = { ...filters }
    for (const key of [
      'username',
      'request_id',
      'session',
      'model',
      'group_name',
    ] as const) {
      if (next[key]) next[key] = next[key].trim() || undefined
    }
    setDraft(next)
    props.onApply(next)
  }
  const input = (
    key:
      | 'username'
      | 'user'
      | 'request_id'
      | 'session'
      | 'model'
      | 'group_name',
    label: string
  ) => (
    <LogsFilterField>
      <LogsFilterInput
        aria-label={label}
        placeholder={label}
        inputMode={key === 'user' ? 'numeric' : 'text'}
        value={draft[key] ?? ''}
        onChange={(event) => {
          const value = event.target.value
          if (key === 'user' && value && !/^[1-9]\d*$/.test(value)) return
          setDraft({ ...draft, [key]: value || undefined })
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            search(draft)
          }
        }}
      />
    </LogsFilterField>
  )
  const select = (
    key: 'category' | 'severity' | 'action' | 'ai_review' | 'scope',
    label: string,
    values: string[]
  ) => (
    <LogsFilterField>
      <Combobox
        aria-label={label}
        className='w-full'
        options={[
          {
            value: 'all',
            label: key === 'category' ? t('All categories') : label,
          },
          ...options(values),
        ]}
        value={draft[key] ?? 'all'}
        onValueChange={(value) =>
          setDraft({ ...draft, [key]: value === 'all' ? undefined : value })
        }
      />
    </LogsFilterField>
  )
  const username = input('username', t('Username'))
  const userId = input('user', t('User ID'))
  const dates = events && (
    <LogsFilterField wide>
      <CompactDateTimeRangePicker
        start={
          draft.from === undefined ? undefined : new Date(draft.from * 1000)
        }
        end={
          draft.until === undefined
            ? undefined
            : new Date((draft.until - 1) * 1000)
        }
        onChange={({ start, end }) =>
          setDraft({
            ...draft,
            from: start ? Math.floor(start.getTime() / 1000) : undefined,
            // The API uses an exclusive upper bound, the picker includes the selected second.
            until: end ? Math.floor(end.getTime() / 1000) + 1 : undefined,
          })
        }
      />
    </LogsFilterField>
  )
  const eventFields = events && (
    <>
      {input('request_id', t('Request ID'))}
      {select('category', t('Category'), [
        ...(props.settings ? Object.keys(props.settings.rules) : categories),
        'cyber',
      ])}
    </>
  )
  const advanced = events ? (
    <>
      {userId}
      {input('model', t('Model'))}
      {input('group_name', t('Group'))}
      {input('session', t('Session'))}
      {select('severity', t('Severity'), ['low', 'medium', 'high', 'critical'])}
      {props.view === 'upstream'
        ? select('ai_review', t('AI review'), ['reviewed', 'missing'])
        : select('scope', t('Scope'), [
            'session',
            'input',
            'token',
            'user',
            'replay',
          ])}
      {select('action', t('Action'), [
        'allow',
        'observe',
        'record',
        'block',
        'block_after',
        'denied',
      ])}
    </>
  ) : undefined
  const advancedCount = events
    ? [
        draft.user,
        draft.model,
        draft.group_name,
        draft.session,
        draft.severity,
        draft.scope,
        draft.ai_review,
        draft.action,
      ].filter(Boolean).length
    : 0
  const toggle = events ? 'grouped' : 'active'
  const showToggle = events || (props.view === 'sessions' && !!props.settings)
  return (
    <div className='shrink-0 space-y-2'>
      <LogsFilterToolbar
        key={props.applied.grouped ? 'hourly' : 'individual'}
        table={props.table}
        primaryFilters={
          <>
            {dates}
            {username}
            {events ? eventFields : userId}
          </>
        }
        advancedFilters={advanced}
        mobilePinnedFilters={events ? dates : username}
        mobileFilters={
          events ? (
            <>
              {username}
              {eventFields}
              {advanced}
            </>
          ) : (
            userId
          )
        }
        mobileFilterCount={
          events
            ? advancedCount +
              [draft.username, draft.request_id, draft.category].filter(Boolean)
                .length
            : Number(!!draft.user)
        }
        advancedFilterCount={advancedCount}
        hasAdvancedActiveFilters={advancedCount > 0}
        hasActiveFilters={
          Object.values(draft).some(Boolean) ||
          Object.values(props.applied).some(Boolean)
        }
        searchLoading={props.isFetching}
        actionStart={
          <>
            {events && props.settings && (
              <Button
                type='button'
                variant={props.applied.with_excerpt ? 'default' : 'outline'}
                aria-pressed={!!props.applied.with_excerpt}
                disabled={invalidRange}
                onClick={() =>
                  search({
                    ...draft,
                    with_excerpt: !props.applied.with_excerpt || undefined,
                  })
                }
              >
                {t('With excerpts only')}
              </Button>
            )}
            {showToggle && (
              <Button
                type='button'
                variant={props.applied[toggle] ? 'default' : 'outline'}
                aria-pressed={!!props.applied[toggle]}
                disabled={invalidRange}
                onClick={() =>
                  search({
                    ...draft,
                    [toggle]: !props.applied[toggle] || undefined,
                  })
                }
              >
                {events ? t('Group by hour') : t('Active restrictions')}
              </Button>
            )}
          </>
        }
        onSearch={() => search(draft)}
        onReset={() => {
          setDraft({})
          props.onApply({})
        }}
      />
      {events && props.settings && !props.settings.store_excerpts && (
        <p className='text-muted-foreground text-sm'>
          {t(
            'Excerpts are off. Enable them in Settings → Restrictions to see future request content.'
          )}
        </p>
      )}
      {props.view === 'records' &&
        props.settings?.store_excerpts &&
        props.settings.allow_sample_percent === 0 && (
          <p className='text-muted-foreground text-sm'>
            {t('Excerpt sampling for allowed requests is off.')}
          </p>
        )}
      {invalidRange && (
        <Alert variant='destructive'>
          <AlertDescription>
            {t('End time must be after start time')}
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}
