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

import { Button } from '@/components/ui/button'
import { autoStrategies, type AutoStrategy } from '@/lib/auto-strategy'

export function AutoStrategyPicker({
  value,
  onChange,
}: {
  value: AutoStrategy
  onChange: (strategy: AutoStrategy) => void
}) {
  const { t } = useTranslation()
  const labels = {
    cost: t('Lowest cost'),
    stability: t('Most stable'),
    speed: t('Fastest'),
    custom: t('Custom order'),
  }
  return (
    <fieldset className='space-y-2'>
      <legend className='text-sm font-medium'>{t('Routing strategy')}</legend>
      <div className='grid grid-cols-2 gap-2 sm:grid-cols-4'>
        {autoStrategies.map((strategy) => (
          <Button
            key={strategy}
            type='button'
            size='sm'
            className='h-auto min-h-8 whitespace-normal'
            variant={strategy === value ? 'default' : 'outline'}
            aria-pressed={value === strategy}
            onClick={() => onChange(strategy)}
          >
            {labels[strategy]}
          </Button>
        ))}
      </div>
    </fieldset>
  )
}
