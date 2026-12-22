import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { Minus, Plus } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'

import { Button, buttonVariants } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { TextButton } from '@/components/ui/text-link'
import { ApiError } from '@/lib/api'
import {
  isSignedOut,
  isUnauthorized,
  refreshClaims,
  resetHousehold,
  useMyClaims,
} from '@/lib/household'
import { claimItem, isWebLink, type RegistryItem } from '@/lib/registry'
import { useHousehold } from '@/lib/useHousehold'

import { StepTitle } from './StepTitle'

const hasStatus = (error: unknown, status: number) =>
  error instanceof ApiError && error.status === status

// The number in a 409's "Only N left", or null for anything else.
function onlyLeft(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  const found = /^Only (\d+) left$/.exec(error.detail ?? '')
  return found ? Number(found[1]) : null
}

const stepperClass =
  'border-field-border bg-surface text-ink hover:border-field-border hover:bg-lilac-wash hover:text-ink'

function QuantityPicker({
  value,
  max,
  busy,
  onChange,
}: {
  value: number
  max: number
  busy: boolean
  onChange: (value: number) => void
}) {
  return (
    <div role="group" aria-label="How many?" className="flex flex-col gap-2">
      <span className="text-xs font-medium tracking-caps text-sage-deep uppercase">
        How many?
      </span>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          size="icon"
          aria-label="One fewer"
          className={stepperClass}
          disabled={busy || value <= 1}
          focusableWhenDisabled
          onClick={() => onChange(value - 1)}
        >
          <Minus aria-hidden="true" />
        </Button>
        <span aria-live="polite" className="min-w-8 text-center font-medium">
          {value}
        </span>
        <Button
          variant="secondary"
          size="icon"
          aria-label="One more"
          className={stepperClass}
          disabled={busy || value >= max}
          focusableWhenDisabled
          onClick={() => onChange(value + 1)}
        >
          <Plus aria-hidden="true" />
        </Button>
        <span className="text-ink-muted">{max} still needed</span>
      </div>
    </div>
  )
}

// The content of the claim dialog, one step at a time. `item` is as it was when it opened.
export function ClaimDialog({
  item,
  onClose,
}: {
  item: RegistryItem
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const me = useHousehold()
  const signedOut = isSignedOut(me)
  const claims = useMyClaims(me.data !== undefined && !signedOut)
  const [left, setLeft] = useState(item.desired - item.claimed)
  const [picked, setQuantity] = useState(1)
  // A refused claim can lower what's left below what was picked.
  const quantity = Math.min(picked, left)
  // Two clicks in one tick both see the mutation idle, since React hears about it on a timer.
  const sending = useRef(false)
  const mutationKey = ['claim', item.id]
  // Also true in a dialog reopened while an earlier claim is still on its way.
  const busy = useIsMutating({ mutationKey }) > 0
  const claim = useMutation({
    mutationKey,
    mutationFn: (count: number) => claimItem(item.id, count),
    // Awaited, so the page is up to date before the thank-you appears.
    onSuccess: () => refreshClaims(queryClient),
    onError: async (error) => {
      // Not awaited: the message shouldn't wait for /me to be asked again.
      if (isUnauthorized(error)) {
        void resetHousehold(queryClient)
        return
      }
      // Any other failure may still have saved the claim, if only the answer was lost.
      await refreshClaims(queryClient)
      const short = onlyLeft(error)
      if (short !== null) setLeft(short)
    },
    onSettled: () => {
      sending.current = false
    },
  })
  const send = () => {
    if (sending.current) return
    sending.current = true
    claim.mutate(quantity)
  }

  const back = <TextButton onClick={onClose}>Back to the registry</TextButton>

  if (claim.isSuccess) {
    return (
      <>
        <StepTitle key="done">Thank you!</StepTitle>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {isWebLink(item.store_url) ? (
            <a
              href={item.store_url}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants()}
            >
              Go to store
            </a>
          ) : null}
          {back}
        </div>
      </>
    )
  }

  // A step that can only be closed.
  const deadEnd = (step: string, message: ReactNode) => (
    <>
      <StepTitle key={step}>{item.name}</StepTitle>
      {message}
      <TextButton className="self-start" onClick={onClose}>
        Back to the registry
      </TextButton>
    </>
  )
  const problem = (message: string) => (
    <ErrorNote role="alert">{message}</ErrorNote>
  )

  if (isUnauthorized(claim.error) || signedOut) {
    return deadEnd(
      'ended',
      problem(
        'Your sign-in ended, so nothing was claimed. Open your personal link to continue.',
      ),
    )
  }

  if (me.isError) {
    return (
      <>
        <StepTitle key="failed">{item.name}</StepTitle>
        <ErrorNote role="alert">Something went wrong. Try again.</ErrorNote>
        <Button
          variant="secondary"
          className="self-start"
          onClick={() => void me.refetch()}
        >
          Try again
        </Button>
      </>
    )
  }

  if (!me.data) {
    return (
      <>
        <StepTitle key="loading">{item.name}</StepTitle>
        <p className="text-ink-muted">Loading…</p>
      </>
    )
  }

  if (claims.data?.hidden_for_admin || hasStatus(claim.error, 403)) {
    return deadEnd(
      'admin',
      <p>
        You&apos;re signed in to the admin dashboard. Use Mark covered there
        instead.
      </p>,
    )
  }

  if (hasStatus(claim.error, 404)) {
    return deadEnd(
      'not-found',
      problem('This gift is no longer on the registry.'),
    )
  }

  if (left === 0) {
    return deadEnd(
      'gone',
      problem('Someone else got there first. This gift is covered.'),
    )
  }

  return (
    <>
      <StepTitle key="confirm">{item.name}</StepTitle>
      <p className="text-ink-muted">Claiming as {me.data.display_name}</p>
      {left > 1 ? (
        <QuantityPicker
          value={quantity}
          max={left}
          busy={busy}
          onChange={setQuantity}
        />
      ) : null}
      <p>
        The couple will see it&apos;s covered, but not who it&apos;s from, until
        the wedding day.
      </p>
      {claim.isError ? (
        <ErrorNote role="alert">
          {onlyLeft(claim.error) === null
            ? 'Something went wrong. Try again.'
            : `Only ${left} left`}
        </ErrorNote>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button disabled={busy} focusableWhenDisabled onClick={send}>
          {busy ? 'Saving…' : "Yes, I'll get this"}
        </Button>
        <TextButton onClick={onClose}>Cancel</TextButton>
      </div>
    </>
  )
}
