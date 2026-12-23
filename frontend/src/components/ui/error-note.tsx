import { cn } from 'cn'
import { CircleAlert } from 'lucide-react'
import type { ComponentProps } from 'react'

// An error message: ink text, a 2px fig marker and an icon (docs/design/STYLE_GUIDE.md,
// "Errors"). It adds no role of its own: the caller passes role="alert", or an id to point
// aria-describedby at.
function ErrorNote({ className, children, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        'flex items-start gap-2 border-l-2 border-fig pl-3 text-ink',
        className,
      )}
      {...props}
    >
      <CircleAlert aria-hidden="true" className="mt-1 size-4 shrink-0" />
      <div className="min-w-0 wrap-anywhere">{children}</div>
    </div>
  )
}

export { ErrorNote }
