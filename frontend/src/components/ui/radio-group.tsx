import * as React from 'react'
import { Radio as RadioPrimitive } from '@base-ui/react/radio'
import { RadioGroup as RadioGroupPrimitive } from '@base-ui/react/radio-group'
import { cn } from 'cn'

// Attending / Can't make it: radios styled as joined segments, inside a real
// <fieldset> with a <legend> naming the guest (docs/design/STYLE_GUIDE.md,
// "Form fields"). The selected segment fills with lilac and ink text.
function RadioGroup({
  legend,
  className,
  ...props
}: RadioGroupPrimitive.Props & { legend: React.ReactNode }) {
  const legendId = React.useId()

  return (
    <fieldset data-slot="radio-group-fieldset" className="m-0 min-w-0 p-0">
      <legend
        id={legendId}
        className="mb-2 p-0 text-xs leading-snug font-medium tracking-caps text-sage-deep uppercase"
      >
        {legend}
      </legend>
      <RadioGroupPrimitive
        data-slot="radio-group"
        aria-labelledby={legendId}
        className={cn('flex w-full', className)}
        {...props}
      />
    </fieldset>
  )
}

function RadioGroupItem({ className, ...props }: RadioPrimitive.Root.Props) {
  return (
    <RadioPrimitive.Root
      data-slot="radio-group-item"
      className={cn(
        'relative flex h-[52px] flex-1 cursor-pointer items-center justify-center border border-field-border bg-surface px-3 text-[13px] leading-tight font-semibold tracking-caps text-ink uppercase select-none not-first:-ml-px hover:bg-lilac-wash disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive min-[480px]:px-6 data-checked:z-10 data-checked:border-lilac data-checked:bg-lilac data-checked:hover:bg-lilac-hover',
        className,
      )}
      {...props}
    />
  )
}

export { RadioGroup, RadioGroupItem }
