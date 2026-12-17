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

import {
  StaticDataTable,
  type StaticDataTableColumn,
} from '@/components/data-table'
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
import { Checkbox } from '@/components/ui/checkbox'
import { Switch } from '@/components/ui/switch'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { PricingSnapshot } from './api'
import type { ModelTier, ServiceTierRule } from './schema'

function tierSettings(rule?: ServiceTierRule) {
  // The former UF policy forced Fast for every model outside its UF list.
  return {
    force_fast:
      rule?.mode === 'fast' || rule?.mode === 'ultrafast' || !!rule?.force_fast,
    force_ultrafast:
      (rule?.mode === 'ultrafast' && rule.ultrafast_models.length > 0) ||
      !!rule?.force_ultrafast,
    charge_fast: !rule?.free_fast,
    charge_ultrafast: !rule?.free_ultrafast,
  }
}

type TierColumn = keyof ReturnType<typeof tierSettings>

function updateRule(
  rules: Map<string, ServiceTierRule>,
  rule: ServiceTierRule
) {
  if (
    rule.mode === 'auto' &&
    !rule.force_fast &&
    !rule.force_ultrafast &&
    !rule.free_fast &&
    !rule.free_ultrafast &&
    !rule.model_tiers
  ) {
    rules.delete(rule.group)
    return
  }
  rules.set(rule.group, rule)
}

export function ServiceTiers({
  groups: billingGroups,
  models,
  rules,
  disabled,
  onChange,
}: {
  groups: string[]
  models: PricingSnapshot['gpt_models']
  rules: ServiceTierRule[]
  disabled: boolean
  onChange: (rules: ServiceTierRule[]) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [selection, setSelection] = useState<string[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const groups = billingGroups.filter(
    (group) => Object.keys(models[group] ?? {}).length > 0
  )
  const byGroup = new Map(rules.map((rule) => [rule.group, rule]))
  const selected = groups.filter((group) => selection.includes(group))
  const allSelected = selected.length > 0 && selected.length === groups.length
  const batchSettings = selected.map((group) =>
    tierSettings(byGroup.get(group))
  )

  function change(targets: string[], field: TierColumn, checked: boolean) {
    const next = new Map(byGroup)
    for (const group of targets) {
      const rule = byGroup.get(group)
      const settings = tierSettings(rule)
      if (settings[field] === checked) continue
      settings[field] = checked
      if (field === 'force_fast') settings.charge_fast = !checked
      if (field === 'force_ultrafast') settings.charge_ultrafast = !checked

      const fees = {
        free_fast: !settings.charge_fast,
        free_ultrafast: !settings.charge_ultrafast,
      }
      if (
        rule &&
        rule.mode !== 'auto' &&
        (field === 'charge_fast' || field === 'charge_ultrafast')
      ) {
        next.set(group, { ...rule, ...fees })
        continue
      }
      updateRule(next, {
        group,
        mode: 'auto',
        model_tiers: rule?.model_tiers,
        force_fast: settings.force_fast,
        force_ultrafast: settings.force_ultrafast,
        ...fees,
        ultrafast_models: [],
        standard_models: [],
      })
    }
    onChange([...next.values()])
  }

  const controls: [TierColumn, string][] = [
    ['force_fast', t('Force Fast')],
    ['force_ultrafast', t('Force UltraFast')],
    ['charge_fast', t('Charge for Fast')],
    ['charge_ultrafast', t('Charge for UltraFast')],
  ]
  const columns: StaticDataTableColumn<string | null>[] = [
    {
      id: 'group',
      header: (
        <div className='flex items-center gap-3'>
          <Checkbox
            aria-label={t('Select all')}
            checked={allSelected}
            indeterminate={selected.length > 0 && !allSelected}
            disabled={disabled || !groups.length}
            onCheckedChange={(checked) => setSelection(checked ? groups : [])}
          />
          {t('Billing group')}
        </div>
      ),
      cell: (group) => {
        if (group === null) {
          return (
            <div className='flex flex-wrap items-center gap-2 font-medium'>
              <span aria-live='polite'>
                {t('{{count}} / {{max}} groups selected', {
                  count: formatNumber(selected.length, locale),
                  max: formatNumber(groups.length, locale),
                })}
              </span>
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={
                  disabled || !selected.some((name) => byGroup.has(name))
                }
                onClick={() =>
                  onChange(
                    rules.filter((rule) => !selected.includes(rule.group))
                  )
                }
              >
                {t('Restore defaults')}
              </Button>
            </div>
          )
        }
        const rule = byGroup.get(group)
        return (
          <div className='flex items-center gap-3'>
            <Checkbox
              aria-label={group}
              checked={selected.includes(group)}
              disabled={disabled}
              onCheckedChange={(checked) =>
                setSelection(
                  checked
                    ? [...selected, group]
                    : selected.filter((name) => name !== group)
                )
              }
            />
            <div className='max-w-xs min-w-28 font-medium wrap-anywhere whitespace-normal'>
              {group}
              {rule && rule.mode !== 'auto' && (
                <p
                  data-table-text='secondary'
                  className='text-muted-foreground'
                >
                  {t(
                    'Changing a forced tier replaces the old model rules with automatic selection.'
                  )}
                </p>
              )}
            </div>
          </div>
        )
      },
    },
    {
      id: 'models',
      header: t('Models'),
      cell: (group) =>
        group !== null && (
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={disabled}
            onClick={() => setEditing(group)}
          >
            {t('Model settings')}
            <span aria-hidden='true' className='text-muted-foreground'>
              {formatNumber(Object.keys(models[group]).length, locale)}
            </span>
          </Button>
        ),
    },
  ]
  for (const [field, label] of controls) {
    columns.push({
      id: field,
      header: label,
      className: 'min-w-24 text-center whitespace-normal',
      cellClassName: 'text-center',
      cell: (group) => {
        if (group === null) {
          const checked = batchSettings.every((settings) => settings[field])
          const mixed =
            !checked && batchSettings.some((settings) => settings[field])
          return (
            <Checkbox
              className='data-indeterminate:bg-primary/30 mx-auto'
              aria-label={label}
              checked={checked}
              indeterminate={mixed}
              disabled={disabled}
              onCheckedChange={(value) => change(selected, field, value)}
            />
          )
        }
        return (
          <Switch
            aria-label={label}
            checked={tierSettings(byGroup.get(group))[field]}
            disabled={disabled}
            onCheckedChange={(checked) => change([group], field, checked)}
          />
        )
      },
    })
  }

  return (
    <Card className='min-w-0 shadow-none'>
      <CardHeader className='gap-2'>
        <CardTitle>{t('GPT acceleration')}</CardTitle>
        <CardDescription>
          {t(
            'Select groups to edit them together. Forcing a tier waives its surcharge by default. With both enabled, supported models use UltraFast first, then Fast.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-3'>
        <StaticDataTable
          columns={columns}
          tableProps={{ 'aria-label': t('GPT acceleration') }}
          data={selected.length ? [null, ...groups] : groups}
          getRowKey={(group) => group ?? ''}
          getRowClassName={(group) => {
            if (group === null) return 'bg-primary/10'
            if (selected.includes(group)) return 'bg-muted/40'
          }}
          emptyContent={
            <EmptyState title={t('No billing groups have GPT text models.')} />
          }
        />
        <p className='text-muted-foreground text-sm'>
          {t(
            'Only groups with GPT text models are listed. Surcharges apply only to acceleration confirmed by the upstream.'
          )}
        </p>
      </CardContent>
      {editing !== null && models[editing] && (
        <ModelTierDialog
          group={editing}
          models={models[editing]}
          rule={byGroup.get(editing)}
          onClose={() => setEditing(null)}
          onApply={(limits) => {
            const next = new Map(byGroup)
            const current = byGroup.get(editing) ?? {
              group: editing,
              mode: 'auto',
              free_fast: false,
              free_ultrafast: false,
              ultrafast_models: [],
              standard_models: [],
            }
            updateRule(next, {
              ...current,
              model_tiers: Object.keys(limits).length ? limits : undefined,
            })
            onChange([...next.values()])
            setEditing(null)
          }}
        />
      )}
    </Card>
  )
}

function ModelTierDialog(props: {
  group: string
  models: Record<string, ModelTier | ''>
  rule?: ServiceTierRule
  onClose: () => void
  onApply: (limits: Record<string, ModelTier>) => void
}) {
  const { t } = useTranslation()
  const { rule, models } = props
  const [limits, setLimits] = useState<Record<string, ModelTier>>(
    rule?.model_tiers ?? {}
  )

  function defaultTier(model: string) {
    if (rule?.standard_models.includes(model)) return 'standard'
    if (rule?.mode === 'ultrafast' || rule?.ultrafast_models.length) {
      return rule.ultrafast_models.includes(model) ? 'ultrafast' : 'priority'
    }
    return models[model]
  }

  function setTier(model: string, tier?: ModelTier) {
    const next = { ...limits }
    if (tier && tier !== defaultTier(model)) next[model] = tier
    else delete next[model]
    setLimits(next)
  }

  const columns: StaticDataTableColumn<string>[] = [
    {
      id: 'model',
      header: t('Model'),
      cellClassName: 'min-w-28 wrap-anywhere whitespace-normal',
      cell: (model) => {
        const tier = limits[model] ?? defaultTier(model)
        return (
          <div className='font-medium'>
            {model}
            {(!tier || tier === 'standard') && (
              <p data-table-text='secondary' className='text-muted-foreground'>
                {tier === 'standard' ? t('Standard') : t('Follow client')}
              </p>
            )}
          </div>
        )
      },
    },
    {
      id: 'fast',
      header: t('Fast'),
      className: 'text-center',
      cell: (model) => {
        const tier = limits[model] ?? defaultTier(model)
        return (
          <Checkbox
            className='mx-auto'
            aria-label={t('Fast')}
            checked={tier === 'priority' || tier === 'ultrafast'}
            onCheckedChange={(value) =>
              setTier(model, value ? 'priority' : 'standard')
            }
          />
        )
      },
    },
    {
      id: 'ultrafast',
      header: t('UltraFast'),
      className: 'text-center',
      cell: (model) => (
        <Checkbox
          className='mx-auto'
          aria-label={t('UltraFast')}
          checked={(limits[model] ?? defaultTier(model)) === 'ultrafast'}
          onCheckedChange={(value) =>
            setTier(model, value ? 'ultrafast' : 'priority')
          }
        />
      ),
    },
    {
      id: 'reset',
      header: t('Settings'),
      cell: (model) =>
        limits[model] ? (
          <Button
            type='button'
            variant='ghost'
            size='sm'
            onClick={() => setTier(model)}
          >
            {t('Use default')}
          </Button>
        ) : (
          <span className='text-muted-foreground'>{t('Default')}</span>
        ),
    },
  ]

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
      title={`${t('Model settings')} · ${props.group}`}
      description={t(
        'These limits apply to forced and client-selected tiers. UltraFast includes Fast. Turning off Fast restricts the model to Standard.'
      )}
      footer={
        <>
          <Button
            type='button'
            className='sm:mr-auto'
            variant='ghost'
            disabled={!Object.keys(limits).length}
            onClick={() => setLimits({})}
          >
            {t('Restore defaults')}
          </Button>
          <Button type='button' variant='outline' onClick={props.onClose}>
            {t('Cancel')}
          </Button>
          <Button type='button' onClick={() => props.onApply(limits)}>
            {t('Apply')}
          </Button>
        </>
      }
    >
      <StaticDataTable
        columns={columns}
        tableProps={{ 'aria-label': t('Model settings') }}
        data={Object.keys(models).sort().reverse()}
        getRowKey={(model) => model}
      />
    </Dialog>
  )
}
