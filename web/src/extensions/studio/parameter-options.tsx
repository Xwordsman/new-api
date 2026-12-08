import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

export function AspectRatioOptions({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: { value: string; label: string; disabled?: boolean }[]
  value: string
  onChange: (value: string) => void
}) {
  return (
    <div className='studio-parameter-field'>
      <span>{label}</span>
      <div className='studio-ratio-grid' role='group' aria-label={label}>
        {options.map((option) => {
          const [width, height] = (option.value || '1:1').split(':').map(Number)
          const edge = Math.max(width, height)
          return (
            <Button
              key={option.value}
              type='button'
              size='sm'
              variant='ghost'
              disabled={option.disabled}
              aria-pressed={value === option.value}
              onClick={() => onChange(option.value)}
            >
              <span
                className='studio-ratio-shape'
                data-auto={!option.value || undefined}
                aria-hidden='true'
                style={{
                  width: Math.max(7, (21 * width) / edge),
                  height: Math.max(7, (21 * height) / edge),
                }}
              />
              {option.label}
            </Button>
          )
        })}
      </div>
    </div>
  )
}

export function ParameterOptions({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: { value: string; label: string; disabled?: boolean }[]
  value: string
  onChange: (value: string) => void
}) {
  return (
    <div className='studio-parameter-field'>
      <span>{label}</span>
      <ToggleGroup
        className='studio-parameter-options'
        aria-label={label}
        value={[value]}
        onValueChange={([next]) => {
          if (next !== undefined) onChange(next)
        }}
        size='sm'
        spacing={1}
      >
        {options.map((option) => (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            disabled={option.disabled}
          >
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  )
}
