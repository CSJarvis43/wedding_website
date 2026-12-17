import * as React from 'react'
import { cn } from 'cn'

// Label above the field: 12px, uppercase, tracked, sage-deep.
function Label({ className, ...props }: React.ComponentProps<'label'>) {
  return (
    <label
      data-slot="label"
      className={cn(
        'flex items-center gap-2 text-xs leading-snug font-medium tracking-caps text-sage-deep uppercase select-none peer-disabled:cursor-not-allowed peer-disabled:opacity-50',
        className,
      )}
      {...props}
    />
  )
}

export { Label }
