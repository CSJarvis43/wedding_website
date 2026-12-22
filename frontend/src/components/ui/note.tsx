import { cn } from 'cn'
import type { ComponentProps } from 'react'

// A sage-wash panel for something worth knowing (docs/design/STYLE_GUIDE.md). At most one
// per page. Links in it are terracotta-deep: plain terracotta fails on the wash.
function Note({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        'bg-sage-wash px-4 py-3 text-ink [&_a]:text-terracotta-deep',
        className,
      )}
      {...props}
    />
  )
}

export { Note }
