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
import { Plus } from 'lucide-react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StaticDataTable } from '@/components/data-table/static/static-data-table'
import { StaticRowActions } from '@/components/data-table/static/static-row-actions'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Combobox } from '@/components/ui/combobox'
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getUser } from '@/features/users/api'
import { useDebounce } from '@/hooks/use-debounce'
import { toIntlLocale } from '@/i18n/languages'
import { requireServerSuccess } from '@/lib/server-error-message'

import { userRatioSchema, type UserRatio } from './schema'

export function UserRatios(props: {
  groups: string[]
  rules: UserRatio[]
  userNames?: Record<number, string>
  onUserVerified: (id: number, username: string) => void
  disabled: boolean
  onChange: (rules: UserRatio[]) => void
}) {
  const { t, i18n } = useTranslation()
  const [selected, setSelected] = useState<string | null>(null)
  const [emptyGroups, setEmptyGroups] = useState<string[]>([])
  const [draft, setDraft] = useState<{ group: string; rule?: UserRatio }>()
  const visibleGroups = new Set(emptyGroups)
  for (const rule of props.rules) visibleGroups.add(rule.group)
  const groups = props.groups.filter((name) => visibleGroups.has(name))
  const availableGroups = props.groups.filter(
    (name) => !visibleGroups.has(name)
  )
  const group =
    selected && groups.includes(selected) ? selected : (groups[0] ?? null)
  const rows = props.rules.filter((rule) => rule.group === group)
  const ratioFormat = new Intl.NumberFormat(
    toIntlLocale(i18n.resolvedLanguage || i18n.language),
    { maximumSignificantDigits: 17 }
  )
  const title = t('Personal ratios')
  return (
    <Card className='min-w-0 shadow-none'>
      <CardHeader className='gap-2 border-b'>
        <CardTitle>{title}</CardTitle>
        <CardDescription>
          {t(
            'Apply public discounts first, then use the lower of the resulting ratio and the personal ratio for this billing group.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className='min-w-0'>
        <Tabs value={group} onValueChange={setSelected} className='gap-4'>
          <div className='flex flex-wrap items-center gap-3'>
            <span className='text-sm font-medium'>{t('Billing group')}</span>
            {group && (
              <TabsList
                aria-label={t('Billing group')}
                activateOnFocus
                className='max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto'
              >
                {groups.map((name) => (
                  <TabsTrigger
                    key={name}
                    value={name}
                    className='h-auto max-w-full flex-none px-3 py-1 wrap-anywhere whitespace-normal'
                  >
                    {name}
                  </TabsTrigger>
                ))}
              </TabsList>
            )}
            {availableGroups.length > 0 && (
              <Combobox
                aria-label={t('Add group')}
                placeholder={t('Add group')}
                className='w-40 max-w-full'
                popupClassName='w-64'
                options={availableGroups.map((name) => ({
                  label: name,
                  value: name,
                }))}
                value={null}
                disabled={props.disabled}
                onValueChange={(name: string | null) => {
                  if (!name) return
                  setEmptyGroups((current) => [...current, name])
                  setSelected(name)
                }}
              />
            )}
            <Button
              type='button'
              className='ms-auto'
              disabled={!group || props.disabled}
              onClick={() => group && setDraft({ group })}
            >
              <Plus aria-hidden />
              {t('Add User')}
            </Button>
          </div>
          {group && (
            <TabsContent key={group} value={group} className='min-w-0'>
              <StaticDataTable
                tableProps={{ 'aria-label': title }}
                data={rows}
                emptyContent={
                  <EmptyState
                    className='min-h-32'
                    title={t('No personal ratios configured')}
                  />
                }
                getRowKey={(rule) => `${rule.user_id}-${rule.group}`}
                columns={[
                  {
                    id: 'user',
                    header: t('User ID'),
                    cell: (rule) => String(rule.user_id),
                  },
                  {
                    id: 'username',
                    header: t('Username'),
                    cell: (rule) =>
                      props.userNames?.[rule.user_id] ??
                      t('User does not exist'),
                  },
                  {
                    id: 'ratio',
                    header: t('Personal ratio'),
                    cell: (rule) => ratioFormat.format(rule.ratio),
                  },
                  {
                    id: 'actions',
                    header: t('Actions'),
                    className: 'text-right',
                    cell: (rule) => (
                      <StaticRowActions
                        editLabel={t('Edit')}
                        deleteLabel={t('Delete')}
                        menuLabel={t('Open menu')}
                        editDisabled={props.disabled}
                        deleteDisabled={props.disabled}
                        onEdit={() => setDraft({ group: rule.group, rule })}
                        onDelete={() =>
                          props.onChange(
                            props.rules.filter(
                              (item) =>
                                item.group !== rule.group ||
                                item.user_id !== rule.user_id
                            )
                          )
                        }
                      />
                    ),
                  },
                ]}
              />
            </TabsContent>
          )}
          {!group && (
            <EmptyState
              className='min-h-32'
              title={
                props.groups.length
                  ? t('No groups yet. Add a group to get started.')
                  : t('No available groups')
              }
            />
          )}
        </Tabs>
      </CardContent>
      {draft && (
        <UserRatioDialog
          group={draft.group}
          rule={draft.rule}
          rules={props.rules}
          onClose={() => setDraft(undefined)}
          onApply={(rule, username) => {
            props.onUserVerified(rule.user_id, username)
            if (draft.rule) {
              props.onChange(
                props.rules.map((item) =>
                  item.group === rule.group && item.user_id === rule.user_id
                    ? rule
                    : item
                )
              )
            } else {
              setEmptyGroups((current) =>
                current.filter((name) => name !== rule.group)
              )
              props.onChange([...props.rules, rule])
            }
            setDraft(undefined)
          }}
        />
      )}
    </Card>
  )
}

function UserRatioDialog(props: {
  group: string
  rule?: UserRatio
  rules: UserRatio[]
  onApply: (rule: UserRatio, username: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [input, setInput] = useState(props.rule?.user_id.toString() ?? '')
  const [ratio, setRatio] = useState(props.rule?.ratio.toString() ?? '')
  const userId = Number(input)
  const validId =
    /^\d+$/.test(input) && Number.isSafeInteger(userId) && userId > 0
  const duplicate =
    !props.rule &&
    props.rules.some(
      (rule) => rule.group === props.group && rule.user_id === userId
    )
  const lookup = useDebounce(userId, 250)
  const user = useQuery({
    queryKey: ['group-pricing', 'user', lookup],
    enabled: validId && !duplicate && lookup === userId,
    retry: false,
    queryFn: async () => {
      const data = requireServerSuccess(await getUser(lookup)).data
      return data?.id === lookup ? data.username : null
    },
  })
  let error = ''
  if (input && !validId) error = t('Invalid user ID')
  else if (duplicate) {
    error = t('This user already has a personal ratio for this group.')
  } else if (lookup === userId && user.isError) {
    error = t('Failed to fetch user information')
  } else if (lookup === userId && user.data === null) {
    error = t('User does not exist')
  }
  const username =
    validId && lookup === userId && !error && !user.isFetching
      ? user.data
      : null
  const parsed = userRatioSchema.safeParse({
    user_id: userId,
    group: props.group,
    ratio: Number(ratio),
  })
  const invalidRatio =
    !!ratio && !(Number(ratio) > 0 && Number.isFinite(Number(ratio)))
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
      title={props.rule ? t('Edit ratio override') : t('Add User')}
      description={`${t('Billing group')} · ${props.group}`}
      contentHeight='auto'
      footer={
        <>
          <Button type='button' variant='outline' onClick={props.onClose}>
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            disabled={!username || !parsed.success}
            onClick={() => {
              if (username && parsed.success) {
                props.onApply(parsed.data, username)
              }
            }}
          >
            {props.rule ? t('Apply') : t('Add')}
          </Button>
        </>
      }
    >
      <FieldGroup className='py-4'>
        <Field data-invalid={!!error}>
          <FieldLabel htmlFor={id}>{t('User ID')}</FieldLabel>
          <Input
            id={id}
            inputMode='numeric'
            value={input}
            disabled={!!props.rule}
            onChange={(e) => setInput(e.target.value.trim())}
            aria-invalid={!!error}
            aria-describedby={`${id}-status`}
          />
          <div id={`${id}-status`} aria-live='polite'>
            {error ? (
              <FieldError>{error}</FieldError>
            ) : (
              input && (
                <FieldDescription>
                  {username ?? t('Loading...')}
                </FieldDescription>
              )
            )}
          </div>
        </Field>
        <Field data-invalid={invalidRatio}>
          <FieldLabel htmlFor={`${id}-ratio`}>{t('Personal ratio')}</FieldLabel>
          <Input
            id={`${id}-ratio`}
            type='number'
            min={0}
            step='any'
            value={ratio}
            onChange={(e) => setRatio(e.target.value)}
            aria-invalid={invalidRatio}
            aria-describedby={invalidRatio ? `${id}-error` : undefined}
          />
          {invalidRatio && (
            <FieldError id={`${id}-error`}>
              {t('Enter a positive discounted multiplier.')}
            </FieldError>
          )}
        </Field>
      </FieldGroup>
    </Dialog>
  )
}
