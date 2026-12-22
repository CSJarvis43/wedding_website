import type { ReactNode } from 'react'

import { DialogTitle } from '@/components/ui/dialog'

const focusOnArrival = (element: HTMLElement | null) => element?.focus()

// The title of one step in a claim or undo dialog. It takes focus when the step appears, so a
// screen reader announces it. Give each step its own `key`, or the title is reused.
export function StepTitle({ children }: { children: ReactNode }) {
  return (
    // No focus ring: it isn't a control, and the close button would cut into it.
    <DialogTitle
      ref={focusOnArrival}
      tabIndex={-1}
      className="focus-visible:outline-none"
    >
      {children}
    </DialogTitle>
  )
}
