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

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { KeyCount } from './api'

export type GroupAction =
  | { kind: 'delete'; name: string; current: string; remove: () => void }
  | { kind: 'purge'; name: string }
  | {
      kind: 'restore'
      name: string
      restore: (name: string, ratio: string) => void
    }
  | { kind: 'reuse'; name: string; original: string; apply: () => void }

export function GroupActionDialog(props: {
  action: GroupAction
  counts?: KeyCount
  hasSettings: boolean
  hasUserRatios?: boolean
  onCancel: () => void
  onConfirm: (clear: boolean, ratio: string) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const id = useId()
  const [checked, setChecked] = useState(props.action.kind === 'delete')
  const [ratio, setRatio] = useState('')
  const kind = props.action.kind
  const deleting = kind === 'delete' || kind === 'purge'
  const invalid =
    !ratio.trim() || !Number.isFinite(Number(ratio)) || Number(ratio) < 0
  const titles = {
    delete: t('Delete group'),
    purge: t('Delete permanently'),
    restore: t('Restore group'),
    reuse: t('Add group'),
  }
  const showChoice =
    props.hasSettings && (kind === 'delete' || kind === 'reuse')
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) props.onCancel()
      }}
      title={
        <span className='break-all'>
          {titles[kind]} · {props.action.name}
        </span>
      }
      desc={
        <div className='space-y-2'>
          <p>
            {t('{{total}} linked API keys, {{enabled}} enabled.', {
              total: formatNumber(props.counts?.total ?? 0, locale),
              enabled: formatNumber(props.counts?.enabled ?? 0, locale),
            })}
          </p>
          {props.hasUserRatios && (
            <p>{t('Deleting this group also removes its personal ratios.')}</p>
          )}
          {kind === 'purge' && (
            <p>
              {t('Remove the saved public discount, appearance and log color.')}
            </p>
          )}
          {!deleting && (
            <p>
              {t(
                'User selection is off by default. Linked keys may work again when access is restored.'
              )}
            </p>
          )}
          <p>{t('Changes take effect when you save group settings.')}</p>
        </div>
      }
      destructive={deleting}
      confirmText={titles[kind]}
      disabled={kind === 'restore' && invalid}
      handleConfirm={() => {
        const clear =
          kind === 'purge' ||
          (showChoice && (kind === 'delete' ? checked : !checked))
        props.onConfirm(clear, ratio)
      }}
    >
      {showChoice && (
        <Field orientation='horizontal'>
          <Checkbox
            id={id}
            checked={checked}
            onCheckedChange={(value) => setChecked(value === true)}
          />
          <FieldLabel htmlFor={id}>
            {kind === 'delete'
              ? t('Also remove the public discount, appearance and log color')
              : t('Reuse the saved discount, appearance and log color')}
          </FieldLabel>
        </Field>
      )}
      {kind === 'restore' && (
        <Field>
          <FieldLabel htmlFor={id}>{t('Base multiplier')}</FieldLabel>
          <Input
            id={id}
            type='number'
            min={0}
            step='any'
            required
            value={ratio}
            aria-invalid={ratio !== '' && invalid}
            onChange={(event) => setRatio(event.target.value)}
          />
        </Field>
      )}
    </ConfirmDialog>
  )
}
