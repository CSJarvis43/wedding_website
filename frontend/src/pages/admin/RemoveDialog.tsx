import type { RefObject } from 'react'

import { FormDialog } from './FormDialog'
import { useHouseholdWrite, writeError } from './householdApi'

// Asks before removing a household or guest.
export function RemoveDialog({
  name,
  consequence,
  remove,
  onDone,
  onClose,
  finalFocus,
  stale,
}: {
  name: string
  consequence: string
  remove: () => Promise<unknown>
  onDone: () => void
  onClose: () => void
  finalFocus?: RefObject<HTMLElement | null>
  stale?: string[]
}) {
  const write = useHouseholdWrite(remove, onDone, stale)

  return (
    <FormDialog
      title={`Remove ${name}?`}
      submitLabel="Remove"
      pendingLabel="Removing…"
      pending={write.isPending}
      error={writeError(write.error, 'remove')}
      onSubmit={() => write.mutate(undefined)}
      onClose={onClose}
      finalFocus={finalFocus}
    >
      <p>{consequence}</p>
    </FormDialog>
  )
}
