import { Search, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'

export function ResourceSearch({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string
  placeholder: string
  value: string
  onChange: (value: string) => void
}) {
  const { t } = useTranslation()
  return (
    <InputGroup className='studio-resource-search'>
      <InputGroupAddon>
        <Search />
      </InputGroupAddon>
      <InputGroupInput
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        aria-label={label}
        placeholder={placeholder}
        maxLength={256}
      />
      {value && (
        <InputGroupAddon align='inline-end'>
          <Button
            variant='ghost'
            size='icon-xs'
            aria-label={t('Clear search')}
            onClick={() => onChange('')}
          >
            <X />
          </Button>
        </InputGroupAddon>
      )}
    </InputGroup>
  )
}
