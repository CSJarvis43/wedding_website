import type { ReactNode } from 'react'

import { ErrorNote } from '@/components/ui/error-note'

// The error line shared by the admin import pages.
export function Alert({ children }: { children: ReactNode }) {
  return (
    <ErrorNote role="alert" className="mt-6">
      {children}
    </ErrorNote>
  )
}
