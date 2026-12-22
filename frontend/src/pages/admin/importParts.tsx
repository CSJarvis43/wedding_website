import { CircleAlert } from 'lucide-react'
import type { ReactNode } from 'react'

// The error line shared by the admin import pages.
export function Alert({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="mt-6 flex items-center gap-2 border-l-2 border-fig pl-3 text-ink"
    >
      <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
      {children}
    </p>
  )
}
