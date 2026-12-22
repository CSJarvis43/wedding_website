import * as React from 'react'
import { Check } from 'lucide-react'
import { cn } from 'cn'

// A native checkbox in the guide's look (docs/design/STYLE_GUIDE.md, "Form fields"): a
// square 20px box with a field border, filled lilac with an ink check when ticked. The label
// is the hit area, at least 44px tall. Extra props (aria-describedby, name...) go to the input.
// With aria-disabled it keeps focus and its place in the tab order, but its tick can't change.
function Checkbox({
  className,
  children,
  onCheckedChange,
  onChange,
  ...props
}: Omit<React.ComponentProps<'input'>, 'type'> & {
  onCheckedChange?: (checked: boolean) => void
}) {
  const held = String(props['aria-disabled']) === 'true'
  return (
    <label
      data-slot="checkbox"
      className={cn(
        'flex min-h-11 cursor-pointer items-center gap-3 text-ink has-disabled:cursor-not-allowed has-disabled:opacity-60 has-aria-disabled:cursor-not-allowed has-aria-disabled:opacity-60',
        className,
      )}
    >
      <span className="relative inline-flex size-5 shrink-0">
        <input
          type="checkbox"
          className="peer size-5 cursor-[inherit] appearance-none border border-field-border bg-surface checked:bg-lilac"
          onChange={(event) => {
            if (held) {
              // Put the tick back before the browser paints it.
              event.target.checked = !event.target.checked
              return
            }
            onChange?.(event)
            onCheckedChange?.(event.target.checked)
          }}
          {...props}
        />
        <Check
          aria-hidden="true"
          strokeWidth={3}
          className="pointer-events-none absolute inset-0.5 hidden size-4 text-ink peer-checked:block"
        />
      </span>
      {children !== undefined && <span>{children}</span>}
    </label>
  )
}

export { Checkbox }
