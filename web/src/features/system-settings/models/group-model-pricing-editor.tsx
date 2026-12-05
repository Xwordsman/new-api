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

import { Combobox } from '@/components/ui/combobox'
import type { PricingCurrency } from '@/features/model-pricing/currency'
import {
  combineBillingExpr,
  splitBillingExprAndRequestRules,
} from '@/features/pricing/lib/billing-expr'

import { SettingsSwitchField } from '../components/settings-form-layout'
import { TieredPricingEditor } from './tiered-pricing-editor'

type GroupModelPricingEditorProps = {
  groups: string[]
  expressions: Record<string, string>
  defaultExpression: string
  modelName: string
  currency: PricingCurrency
  onChange: (expressions: Record<string, string>) => void
}

export function GroupModelPricingEditor(props: GroupModelPricingEditorProps) {
  const { t } = useTranslation()
  const controlId = useId()
  const groups = [
    ...new Set([...props.groups, ...Object.keys(props.expressions)]),
  ]
  const [selection, setSelection] = useState('')
  const group = groups.includes(selection) ? selection : (groups[0] ?? '')
  const expression = props.expressions[group]
  const separate = expression !== undefined
  const { billingExpr, requestRuleExpr } = splitBillingExprAndRequestRules(
    expression ?? props.defaultExpression
  )

  if (!groups.length) return null

  return (
    <section
      className='min-w-0 space-y-3 rounded-lg border p-3'
      aria-label={t('Group-specific pricing')}
    >
      <div className='space-y-1'>
        <h4 className='text-sm font-medium'>{t('Group-specific pricing')}</h4>
        <p className='text-muted-foreground text-xs'>
          {t(
            'Groups inherit the default model price unless a separate price is enabled. Group discounts still apply.'
          )}
        </p>
      </div>
      <Combobox
        aria-label={t('Pricing group')}
        options={groups.map((value) => ({ label: value, value }))}
        value={group}
        onValueChange={(value) => {
          if (value) setSelection(value)
        }}
      />
      <SettingsSwitchField
        controlId={controlId}
        checked={separate}
        label={t('Use a separate price for this group')}
        onCheckedChange={(checked) => {
          const next = { ...props.expressions }
          if (checked) next[group] = props.defaultExpression
          else delete next[group]
          props.onChange(next)
        }}
      />
      {separate ? (
        <TieredPricingEditor
          key={group}
          modelName={props.modelName}
          currency={props.currency}
          billingExpr={billingExpr}
          requestRuleExpr={requestRuleExpr}
          onBillingExprChange={(value) =>
            props.onChange({
              ...props.expressions,
              [group]: combineBillingExpr(value, requestRuleExpr),
            })
          }
          onRequestRuleExprChange={(value) =>
            props.onChange({
              ...props.expressions,
              [group]: combineBillingExpr(billingExpr, value),
            })
          }
        />
      ) : (
        <p className='text-muted-foreground text-xs' role='status'>
          {t('This group uses the default model price.')}
        </p>
      )}
    </section>
  )
}
