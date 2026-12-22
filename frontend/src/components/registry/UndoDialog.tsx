import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { useRef } from 'react'

import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { TextButton } from '@/components/ui/text-link'
import { ApiError } from '@/lib/api'
import { isUnauthorized, refreshClaims, resetHousehold } from '@/lib/household'
import { undoClaim, type Claim, type RegistryItem } from '@/lib/registry'

import { StepTitle } from './StepTitle'

const hasStatus = (error: unknown, status: number) =>
  error instanceof ApiError && error.status === status

// The content of the undo dialog. `claim` is the one it takes back, and `mine` how many of the
// item the household had claimed in all, both as they were when it opened.
export function UndoDialog({
  item,
  claim,
  mine,
  onClose,
}: {
  item: RegistryItem
  claim: Claim
  mine: number
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  // One click, one DELETE, also in a dialog reopened while it's on its way.
  const sending = useRef(false)
  const mutationKey = ['undo', item.id]
  const busy = useIsMutating({ mutationKey }) > 0
  const undo = useMutation({
    mutationKey,
    mutationFn: () => undoClaim(claim.id),
    onSuccess: () => refreshClaims(queryClient),
    onError: async (error) => {
      if (isUnauthorized(error)) {
        void resetHousehold(queryClient)
        return
      }
      await refreshClaims(queryClient)
    },
    onSettled: () => {
      sending.current = false
    },
  })
  const send = () => {
    if (sending.current) return
    sending.current = true
    // These run only while this dialog is still open, after the page is up to date.
    undo.mutate(undefined, {
      onSuccess: onClose,
      onError: (error) => {
        if (hasStatus(error, 404)) onClose()
      },
    })
  }

  const signedOut = isUnauthorized(undo.error)
  if (signedOut || hasStatus(undo.error, 403)) {
    return (
      <>
        <StepTitle key="refused">{`Undo ${item.name}?`}</StepTitle>
        <ErrorNote role="alert">
          {signedOut
            ? "You're no longer signed in, so nothing was undone."
            : ((undo.error as ApiError).detail ??
              'Something went wrong. Try again.')}
        </ErrorNote>
        <TextButton className="self-start" onClick={onClose}>
          Back to the registry
        </TextButton>
      </>
    )
  }

  const stays = mine - claim.quantity
  return (
    <>
      <StepTitle key="undo">{`Undo ${item.name}?`}</StepTitle>
      {stays > 0 ? (
        <p>
          This undoes your latest claim of {claim.quantity}. {stays}{' '}
          {stays > 1 ? 'stay' : 'stays'} yours.
        </p>
      ) : null}
      {undo.isError ? (
        <ErrorNote role="alert">Something went wrong. Try again.</ErrorNote>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button
          variant="secondary"
          disabled={busy}
          focusableWhenDisabled
          onClick={send}
        >
          {busy ? 'Saving…' : 'Undo'}
        </Button>
        <TextButton onClick={onClose}>Keep it</TextButton>
      </div>
    </>
  )
}
