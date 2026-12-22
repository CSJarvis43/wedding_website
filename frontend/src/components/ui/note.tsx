import { cn } from 'cn'
import type { ComponentProps } from 'react'

// A sage-wash panel for something worth knowing (docs/design/STYLE_GUIDE.md). At most one
// per page.
function Note({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn('bg-sage-wash px-4 py-3 text-ink', className)}
      {...props}
    />
  )
}

export { Note }
