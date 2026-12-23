import { Minus, Plus } from 'lucide-react'

import { Button } from '@/components/ui/button'

const stepperClass =
  'border-field-border bg-surface text-ink hover:border-field-border hover:bg-lilac-wash hover:text-ink'

// How many of a gift, from 1 to `max`, the number still needed.
export function QuantityPicker({
  value,
  max,
  busy,
  onChange,
}: {
  value: number
  max: number
  busy: boolean
  onChange: (value: number) => void
}) {
  return (
    <div role="group" aria-label="How many?" className="flex flex-col gap-2">
      <span className="text-xs font-medium tracking-caps text-sage-deep uppercase">
        How many?
      </span>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          size="icon"
          aria-label="One fewer"
          className={stepperClass}
          disabled={busy || value <= 1}
          focusableWhenDisabled
          onClick={() => onChange(value - 1)}
        >
          <Minus aria-hidden="true" />
        </Button>
        <span aria-live="polite" className="min-w-8 text-center font-medium">
          {value}
        </span>
        <Button
          variant="secondary"
          size="icon"
          aria-label="One more"
          className={stepperClass}
          disabled={busy || value >= max}
          focusableWhenDisabled
          onClick={() => onChange(value + 1)}
        >
          <Plus aria-hidden="true" />
        </Button>
        <span className="text-ink-muted">{max} still needed</span>
      </div>
    </div>
  )
}
