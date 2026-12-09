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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  UsageLogGroupColors,
  UsageLogGroupLabel,
} from '@/features/usage-logs/components/usage-log-group-badge'

import { getGroupDisplay, saveGroupDisplay } from './api'
import { groupHexColor, type GroupDisplaySettings } from './types'

export function LogColorWorkspace(props: {
  groups: readonly string[]
  routingGroups: readonly string[]
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const query = useQuery({
    queryKey: ['group-display'],
    queryFn: getGroupDisplay,
    refetchOnWindowFocus: false,
  })
  const [draft, setDraft] = useState<{
    baseline: GroupDisplaySettings
    colors: Record<string, string>
  } | null>(null)
  const save = useMutation({
    mutationFn: saveGroupDisplay,
    onSuccess: async (settings) => {
      client.setQueryData(['group-display'], settings)
      setDraft(null)
      await client.invalidateQueries({ queryKey: ['logs', 'common'] })
      toast.success(t('Saved'))
    },
  })
  const reload = useMutation({
    mutationFn: getGroupDisplay,
    onSuccess: (settings) => {
      client.setQueryData(['group-display'], settings)
      setDraft(null)
    },
  })

  if (query.isPending) return <LoadingState />
  if (!query.data) return <ErrorState onRetry={() => void query.refetch()} />
  const baseline = draft?.baseline ?? query.data
  const original = baseline.log_colors ?? {}
  const colors = draft?.colors ?? original
  const busy = save.isPending || reload.isPending
  const invalid = props.groups.some(
    (group) =>
      Object.hasOwn(colors, group) && !groupHexColor.test(colors[group])
  )

  function updateColor(group: string, color: string) {
    setDraft((current) => {
      const next = { ...(current?.colors ?? original), [group]: color }
      if (!color) delete next[group]
      const unchanged =
        Object.keys(next).length === Object.keys(original).length &&
        Object.entries(next).every(([key, value]) => original[key] === value)
      return unchanged ? null : { baseline, colors: next }
    })
  }

  return (
    <section className='min-w-0 space-y-4'>
      <div className='flex flex-wrap items-start justify-between gap-3'>
        <p className='text-muted-foreground max-w-xl text-sm'>
          {t(
            'Choose a text color for each group and preview it before saving.'
          )}
        </p>
        <div className='flex flex-wrap items-center gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={busy || !draft}
            onClick={() => reload.mutate()}
          >
            {t('Reload')}
          </Button>
          <Button
            type='button'
            size='sm'
            disabled={busy || !draft || invalid}
            onClick={() => {
              // Preserve saved colors for groups no longer in the pricing list.
              const next = new Map(Object.entries(original))
              for (const group of props.groups) {
                if (Object.hasOwn(colors, group)) next.set(group, colors[group])
                else next.delete(group)
              }
              save.mutate({ ...baseline, log_colors: Object.fromEntries(next) })
            }}
          >
            {save.isPending ? t('Saving...') : t('Save changes')}
          </Button>
        </div>
      </div>
      {props.groups.length === 0 ? (
        <EmptyState title={t('No groups yet. Add a group to get started.')} />
      ) : (
        <UsageLogGroupColors groups={props.routingGroups} colors={colors}>
          <ul className='divide-y rounded-md border'>
            {props.groups.map((group) => {
              const value = Object.hasOwn(colors, group) ? colors[group] : ''
              const valid = !value || groupHexColor.test(value)
              return (
                <li
                  key={group}
                  className='grid min-w-0 items-start gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_11rem_auto] sm:gap-3'
                >
                  <div className='bg-background flex h-9 min-w-0 items-center rounded-md border px-3'>
                    <UsageLogGroupLabel group={group} />
                  </div>
                  <div className='space-y-1'>
                    <div className='flex min-w-0 items-center gap-2'>
                      <Input
                        type='color'
                        aria-label={t('Choose color for {{group}}', { group })}
                        value={valid && value ? value : '#2563eb'}
                        disabled={busy}
                        className='h-9 w-12 shrink-0 cursor-pointer p-1'
                        onChange={(event) =>
                          updateColor(group, event.target.value)
                        }
                      />
                      <Input
                        aria-label={t('Hex color for {{group}}', { group })}
                        aria-invalid={!valid || undefined}
                        placeholder={t('Default')}
                        autoComplete='off'
                        spellCheck={false}
                        maxLength={7}
                        value={value}
                        disabled={busy}
                        className='h-9 font-mono'
                        onChange={(event) =>
                          updateColor(group, event.target.value)
                        }
                      />
                    </div>
                    {!valid && (
                      <p className='text-destructive text-xs'>
                        {t(
                          'Use a hex color such as #16a34a, or leave it empty.'
                        )}
                      </p>
                    )}
                  </div>
                  <Button
                    type='button'
                    variant='outline'
                    className='justify-self-start'
                    aria-label={t('Restore default color for {{group}}', {
                      group,
                    })}
                    disabled={busy || !value}
                    onClick={() => updateColor(group, '')}
                  >
                    {t('Restore default')}
                  </Button>
                </li>
              )
            })}
          </ul>
        </UsageLogGroupColors>
      )}
    </section>
  )
}
