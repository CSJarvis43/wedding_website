import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { Minus, Plus } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { Button, buttonVariants } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { TextButton } from '@/components/ui/text-link'
import { ApiError, apiPost } from '@/lib/api'
import {
  isUnauthorized,
  refreshClaims,
  resetHousehold,
  useMyClaims,
} from '@/lib/household'
import { claimItem, isWebLink, type RegistryItem } from '@/lib/registry'
import {
  HOUSEHOLD_ME_KEY,
  useHousehold,
  useSignedOut,
} from '@/lib/useHousehold'

import { NameLookupForm } from './NameLookupForm'
import { StepTitle } from './StepTitle'
import { useEarlierMutation } from './useEarlierMutation'

const SIGN_OUT_KEY = ['signout']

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
  const signedOut = useSignedOut(me)
  const claims = useMyClaims(me.data !== undefined && !signedOut)
  const [lastLeft, setLastLeft] = useState(item.desired - item.claimed)
  const [picked, setQuantity] = useState(1)
  // Two clicks in one tick both see the mutation idle, since React hears about it on a timer.
  const sending = useRef(false)
  const mutationKey = ['claim', item.id]
  // A dialog reopened while an earlier claim is on its way follows that claim to its end.
  const busy = useIsMutating({ mutationKey }) > 0
  const earlier = useEarlierMutation(mutationKey)
  const claim = useMutation({
    mutationKey,
    // Offline, fail at once rather than queue and send after the guest has moved on.
    networkMode: 'always',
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
    },
    onSettled: () => {
      sending.current = false
    },
  })
  // How this dialog's claim went, or else the earlier one's.
  const outcome = claim.status === 'idle' ? earlier : claim
  // A refusal from before the guest gave their name has been dealt with.
  const [dismissed, setDismissed] = useState<Error | null>(null)
  const latestError = useRef<Error | null>(null)
  useEffect(() => {
    latestError.current = outcome?.error ?? null
  })
  const error =
    outcome?.error && outcome.error !== dismissed ? outcome.error : null

  // Once shown, the name lookup stays until /me says who this is: a refetch, or one that fails
  // some other way, must not take away what has been typed.
  const needsLookup = isUnauthorized(error) || signedOut
  const [lookingUp, setLookingUp] = useState(false)
  if (needsLookup && !lookingUp) setLookingUp(true)
  if (!needsLookup && lookingUp && me.isSuccess) setLookingUp(false)
  // The name was accepted, but the browser didn't keep the cookie.
  const [blocked, setBlocked] = useState(false)
  // Signed in after all, so a later sign-out asks for the name again.
  if (blocked && me.isSuccess) setBlocked(false)

  const onRecognized = async () => {
    // Waits for /me to be asked again.
    await resetHousehold(queryClient)
    setDismissed(latestError.current)
    // A dismissed "Only N left" still holds.
    setLastLeft(left)
    setLookingUp(false)
    setBlocked(
      isUnauthorized(queryClient.getQueryState(HOUSEHOLD_ME_KEY)?.error),
    )
  }

  // A refused claim can lower what's left, and so what was picked.
  const left = onlyLeft(error) ?? lastLeft
  const quantity = Math.min(picked, left)

  // "Not you?": another household's browser. A keyed mutation, so a dialog reopened while the
  // sign-out is slow still sends no claim. It holds no names.
  const leave = useMutation({
    mutationKey: SIGN_OUT_KEY,
    networkMode: 'always',
    mutationFn: async () => {
      await apiPost('/api/household/signout')
      await resetHousehold(queryClient)
    },
  })
  const leaving = useIsMutating({ mutationKey: SIGN_OUT_KEY }) > 0
  const claiming = useIsMutating({ mutationKey: ['claim'] }) > 0
  // Asked of the cache, which knows before the next render does.
  const signingOut = () =>
    queryClient.isMutating({ mutationKey: SIGN_OUT_KEY }) > 0
  const signOut = () => {
    // A claim on its way, for this gift or another, would go out under the name being left.
    if (sending.current || claiming || signingOut()) return
    leave.mutate()
  }

  const send = () => {
    if (sending.current || signingOut()) return
    sending.current = true
    leave.reset()
    // Kept, since sending clears the refusal it came from.
    setLastLeft(left)
    claim.mutate(quantity)
  }

  const back = <TextButton onClick={onClose}>Back to the registry</TextButton>

  if (outcome?.status === 'success') {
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

  if (blocked) {
    return deadEnd(
      'blocked',
      problem(
        "We couldn't sign you in on this browser. Please open your personal link.",
      ),
    )
  }

  if (needsLookup || lookingUp) {
    return (
      <>
        <StepTitle key="who">First, who are you?</StepTitle>
        <NameLookupForm onRecognized={onRecognized} />
      </>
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

  if (claims.data?.hidden_for_admin || hasStatus(error, 403)) {
    return deadEnd(
      'admin',
      <p role="alert">
        You&apos;re signed in to the admin dashboard. Use Mark covered there
        instead.
      </p>,
    )
  }

  if (hasStatus(error, 404)) {
    return deadEnd(
      'not-found',
      problem('This gift is no longer on the registry.'),
    )
  }

  // While a claim is on its way, it may be the very one that covered the gift.
  if (left === 0 && !busy) {
    const mine = (claims.data?.claims ?? [])
      .filter((c) => c.item_id === item.id)
      .reduce((total, c) => total + c.quantity, 0)
    return deadEnd(
      'gone',
      problem(
        mine > 0
          ? `This gift is covered, and ${mine} of it is yours.`
          : 'Someone else got there first. This gift is covered.',
      ),
    )
  }

  return (
    <>
      <StepTitle key="confirm">{item.name}</StepTitle>
      <div className="flex flex-wrap items-center gap-x-4">
        <p className="min-w-0 text-ink-muted">
          Claiming as {me.data.display_name}
        </p>
        {/* Not `disabled`, which would drop keyboard focus. */}
        <TextButton
          aria-disabled={claiming || leaving || undefined}
          onClick={signOut}
        >
          Not you?
        </TextButton>
      </div>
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
      {error ? (
        <ErrorNote role="alert">
          {onlyLeft(error) === null
            ? 'Something went wrong. Try again.'
            : `Only ${left} left`}
        </ErrorNote>
      ) : null}
      {leave.isError ? (
        <ErrorNote role="alert">
          Couldn&apos;t sign you out. Try again.
        </ErrorNote>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button disabled={busy || leaving} focusableWhenDisabled onClick={send}>
          {busy ? 'Saving…' : "Yes, I'll get this"}
        </Button>
        <TextButton onClick={onClose}>Cancel</TextButton>
      </div>
    </>
  )
}
