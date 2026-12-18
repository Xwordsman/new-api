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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'

import type { TierConflictResponse } from '../../api'
import {
  defaultAcceleration,
  type GPTAcceleration,
  type TierFees,
} from '../../lib/channel-form'

function TierPrices({ prices }: { prices: TierFees }) {
  const { t } = useTranslation()
  return (
    <span>
      Fast {prices.charge_fast ? t('Additional charge') : t('No surcharge')} ·
      UltraFast{' '}
      {prices.charge_ultrafast ? t('Additional charge') : t('No surcharge')}
    </span>
  )
}

export function AccelerationFields({
  value,
  groups,
  defaults,
  onChange,
  disabled,
}: {
  value?: GPTAcceleration
  groups: string[]
  defaults?: Record<string, GPTAcceleration>
  onChange: (policy: GPTAcceleration) => void
  disabled: boolean
}) {
  const { t } = useTranslation()
  const options = {
    standard: t('Standard'),
    client: t('Follow client'),
    fast: t('Force Fast'),
    ultrafast: t('Force UltraFast'),
  }
  const policy = value ?? defaults?.[groups[0]] ?? defaultAcceleration
  const mixed =
    !value &&
    groups.some((group) => {
      const other = defaults?.[group] ?? defaultAcceleration
      return (
        other.mode !== policy.mode ||
        other.charge_fast !== policy.charge_fast ||
        other.charge_ultrafast !== policy.charge_ultrafast
      )
    })
  return (
    <div
      role='group'
      aria-label={t('GPT acceleration')}
      className='space-y-3 px-4 py-3'
    >
      <div className='text-sm font-medium'>{t('GPT acceleration')}</div>
      <RadioGroup
        aria-label={t('GPT acceleration')}
        className='grid grid-cols-2 gap-2'
        disabled={disabled}
        value={mixed ? '' : policy.mode}
        onValueChange={(mode: GPTAcceleration['mode']) => {
          const charge = mode === 'client'
          onChange({ mode, charge_fast: charge, charge_ultrafast: charge })
        }}
      >
        {Object.entries(options).map(([mode, label]) => (
          <label
            key={mode}
            className='has-data-checked:border-primary has-data-checked:bg-primary/5 flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm'
          >
            <RadioGroupItem value={mode} />
            {label}
          </label>
        ))}
      </RadioGroup>
      {!mixed && policy.mode !== 'standard' && (
        <>
          <div className='grid gap-3 sm:grid-cols-2'>
            {(['charge_fast', 'charge_ultrafast'] as const).map((key) => (
              <label
                key={key}
                className='flex items-center justify-between gap-2 text-sm'
              >
                {key === 'charge_fast'
                  ? t('Charge for Fast')
                  : t('Charge for UltraFast')}
                <Switch
                  disabled={disabled}
                  checked={policy[key]}
                  onCheckedChange={(checked) =>
                    onChange({
                      ...policy,
                      [key]: checked,
                      resolutions: undefined,
                    })
                  }
                />
              </label>
            ))}
          </div>
          <p className='text-muted-foreground text-xs leading-5'>
            {t(
              'Only client-selected acceleration confirmed by the upstream can incur model surcharges. Unsupported tiers fall back automatically.'
            )}
          </p>
        </>
      )}
      {groups.map((group) => {
        const decision = policy.resolutions?.[group]
        const current = defaults?.[group]
        const prices = current ?? decision?.current
        if (!prices) return null
        return (
          <div
            key={group}
            className='text-muted-foreground flex flex-wrap items-center gap-2 text-xs'
          >
            <strong>{group}</strong>
            {mixed && current && options[current.mode]}
            <TierPrices prices={prices} />
            {decision && (
              <>
                <span>
                  {decision.action === 'backup'
                    ? t('Standard tier standby only')
                    : t('Keep group prices and cover extra costs')}
                </span>
                <Button
                  variant='ghost'
                  size='sm'
                  type='button'
                  disabled={disabled}
                  onClick={() => {
                    const resolutions = { ...policy.resolutions }
                    delete resolutions[group]
                    onChange({ ...policy, resolutions })
                  }}
                >
                  {t('Reset')}
                </Button>
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}

export function TierConflictDialog({
  details,
  onClose,
  onConfirm,
}: {
  details: TierConflictResponse
  onClose: () => void
  onConfirm: (answers: NonNullable<GPTAcceleration['resolutions']>) => void
}) {
  const { t } = useTranslation()
  const [answers, setAnswers] = useState<
    NonNullable<GPTAcceleration['resolutions']>
  >({})
  const conflicts = details.tier_conflicts ?? []
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('GPT acceleration prices differ from group prices')}
      desc={t(
        'Choose how to handle each group. All its channels share the same customer prices.'
      )}
      confirmText={t('Save')}
      disabled={conflicts.some((item) => !Object.hasOwn(answers, item.group))}
      handleConfirm={() => onConfirm(answers)}
    >
      <div className='max-h-[55vh] space-y-4 overflow-y-auto'>
        {conflicts.map(({ group, current, proposed }) => (
          <div className='space-y-2 rounded-md border p-3 text-sm' key={group}>
            <strong>{group}</strong>
            <div className='text-muted-foreground grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs'>
              <span>{t('Group pricing')}</span>
              <TierPrices prices={current} />
              <span>{t('Channel')}</span>
              <TierPrices prices={proposed} />
            </div>
            <RadioGroup
              aria-label={group}
              value={answers[group]?.action ?? ''}
              onValueChange={(action: 'backup' | 'cover' | 'replace') =>
                setAnswers({ ...answers, [group]: { action, current } })
              }
            >
              <label className='flex items-center gap-2'>
                <RadioGroupItem value='backup' />
                {t('Standard tier standby only')}
              </label>
              <label className='flex items-center gap-2'>
                <RadioGroupItem value='cover' />
                {t('Keep group prices and cover extra costs')}
              </label>
              {details.can_replace_tier_prices && (
                <label className='flex items-center gap-2'>
                  <RadioGroupItem value='replace' />
                  {t('Apply channel prices to the whole group')}
                </label>
              )}
            </RadioGroup>
          </div>
        ))}
      </div>
    </ConfirmDialog>
  )
}
