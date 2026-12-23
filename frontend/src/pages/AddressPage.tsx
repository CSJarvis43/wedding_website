import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'

import { AddressFieldset } from '@/components/address/AddressFieldset'
import { SectionHeading } from '@/components/layout/SectionHeading'
import { NameLookupForm } from '@/components/registry/NameLookupForm'
import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { Note } from '@/components/ui/note'
import { apiPut } from '@/lib/api'
import {
  isOtherHousehold,
  isUnauthorized,
  resetHousehold,
} from '@/lib/household'
import {
  EMPTY,
  focusFirstInvalid,
  INPUT_ID,
  serverFieldErrors,
} from '@/lib/addressForm'
import {
  type AddressErrors,
  type AddressField,
  type AddressFields,
  validateAddress,
} from '@/lib/addressRules'
import {
  HOUSEHOLD_ME_KEY,
  type HouseholdMe,
  useHousehold,
} from '@/lib/useHousehold'
import { BLOCKED_MESSAGE, useNameLookup } from '@/lib/useNameLookup'

// Shown once a household's address is saved.
function Thanks({ onAnother }: { onAnother: () => void }) {
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => title.current?.focus(), [])

  return (
    <div className="flex max-w-[720px] flex-col items-start gap-6">
      <div>
        <h1 ref={title} tabIndex={-1} className="outline-none">
          Thank you!
        </h1>
        <div aria-hidden="true" className="mt-4 h-0.5 w-20 bg-marigold" />
      </div>
      <p>We&apos;ll mail your invitation there.</p>
      <Button variant="secondary" className="min-h-11" onClick={onAnother}>
        Send a different address
      </Button>
    </div>
  )
}

// The address form for whoever is signed in. It unmounts when the sign-in ends, and everything
// typed goes with it. What a send leads to is passed to `mutate`, which drops it once the form
// has gone, so a late answer can't reach the next guest.
function AddressForm({
  me,
  focusOnOpen,
  onSent,
  onSignInEnded,
}: {
  me: HouseholdMe
  focusOnOpen: boolean
  onSent: (householdId: number) => void
  onSignInEnded: () => void
}) {
  const queryClient = useQueryClient()
  const [values, setValues] = useState<AddressFields>(EMPTY)
  const [errors, setErrors] = useState<AddressErrors>({})
  const [general, setGeneral] = useState(false)
  // The household a send was refused for, because the cookie had moved on to another.
  const [refusedFor, setRefusedFor] = useState<number | null>(null)

  const save = useMutation({
    mutationFn: (address: AddressFields & { household_id: number }) =>
      apiPut('/api/household/address', address),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: HOUSEHOLD_ME_KEY })
    },
  })

  useEffect(() => {
    if (focusOnOpen) document.getElementById(INPUT_ID.line1)?.focus()
  }, [focusOnOpen])

  function change(field: AddressField, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: undefined }))
  }

  function onError(error: Error) {
    if (isUnauthorized(error)) {
      onSignInEnded()
      return
    }
    if (isOtherHousehold(error)) {
      setRefusedFor(me.id)
      void queryClient.invalidateQueries({ queryKey: ['household'] })
      return
    }
    const fieldErrors = serverFieldErrors(error)
    if (Object.keys(fieldErrors).length > 0) {
      setErrors(fieldErrors)
      focusFirstInvalid(fieldErrors)
    } else {
      setGeneral(true)
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (save.isPending) return
    setGeneral(false)
    setRefusedFor(null)
    const result = validateAddress(values)
    setErrors(result.errors)
    if (result.address === null) {
      focusFirstInvalid(result.errors)
      return
    }
    save.mutate(
      { ...result.address, household_id: me.id },
      { onSuccess: () => onSent(me.id), onError },
    )
  }

  return (
    <>
      <p className="min-w-0 self-stretch wrap-anywhere">
        Hi, {me.display_name}. Where should we send your invitation?
      </p>
      {me.has_address && (
        <Note>
          We already have an address for you. Send a new one only if it has
          changed.
        </Note>
      )}

      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-6">
        <AddressFieldset
          values={values}
          errors={errors}
          onChange={change}
          held={save.isPending}
        />

        {/* Only once /me has the new name. */}
        {refusedFor !== null && me.id !== refusedFor && (
          <ErrorNote role="alert">
            You&apos;re now signed in as {me.display_name}. Check that&apos;s
            right, then send again.
          </ErrorNote>
        )}
        {general && (
          <ErrorNote role="alert">Something went wrong. Try again.</ErrorNote>
        )}
        <div>
          <Button type="submit" pending={save.isPending}>
            Send address
          </Button>
        </div>
      </form>
    </>
  )
}

// Where a guest sends their mailing address. Without a personal link, they give their name first
// (the same lookup as the claim dialog, with the same access as the link). A stored address
// is never shown back (D8): the form always starts empty, and a note says one is on file.
export function AddressPage() {
  const queryClient = useQueryClient()
  const me = useHousehold()
  // The household whose address was just saved.
  const [sentFor, setSentFor] = useState<number | null>(null)
  // They asked to send another, so the new form takes focus.
  const [another, setAnother] = useState(false)
  // A save was refused because the sign-in had ended.
  const [refused, setRefused] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)

  const lookup = useNameLookup({
    me,
    refused,
    onSignedIn: () => {
      setRefused(false)
      setAnother(false)
      title.current?.focus()
    },
  })

  // The thanks are for that household only: gone once it signs out or another takes over.
  const thanked = sentFor !== null && me.data?.id === sentFor
  if (sentFor !== null && !thanked) setSentFor(null)

  // When the lookup replaces the form or the thanks, whatever had focus has gone. Not when the
  // page opens on it.
  const asking = lookup.asking && !thanked
  const wasSignedIn = useRef(false)
  useEffect(() => {
    if (!asking) {
      if (me.data) wasSignedIn.current = true
    } else if (wasSignedIn.current) {
      wasSignedIn.current = false
      title.current?.focus()
    }
  }, [asking, me.data])

  // Before the checks on `me`: once the address is saved, a failed refresh of `me` mustn't hide
  // the thanks, or the guest may send it again.
  if (thanked) {
    return (
      <Thanks
        onAnother={() => {
          setAnother(true)
          setSentFor(null)
        }}
      />
    )
  }

  // Before `me.isPending`: asking /me again mustn't take away a name being typed.
  const lookingUp = lookup.blocked || lookup.asking
  if (!lookingUp && me.isPending) {
    return <p className="text-ink-muted">Loading…</p>
  }
  // A failed refresh leaves the household as it was, so a form being filled in stays.
  if (!lookingUp && !me.data) {
    return (
      <div className="flex flex-col items-start gap-6">
        <ErrorNote>Couldn&apos;t load this page. Try again.</ErrorNote>
        <Button onClick={() => void me.refetch()}>Try again</Button>
      </div>
    )
  }

  let step: ReactNode = null
  if (lookup.blocked) {
    step = <ErrorNote role="alert">{BLOCKED_MESSAGE}</ErrorNote>
  } else if (lookup.asking) {
    step = (
      <NameLookupForm
        intro="Tell us your name, so we know whose address this is."
        onRecognized={lookup.onRecognized}
      />
    )
  } else if (me.data) {
    step = (
      <AddressForm
        me={me.data}
        focusOnOpen={another}
        onSent={setSentFor}
        onSignInEnded={() => {
          setRefused(true)
          void resetHousehold(queryClient)
        }}
      />
    )
  }

  return (
    <div className="flex max-w-[720px] flex-col gap-6">
      {/* One heading for every step, so it can take focus as they change. No focus ring: it
          isn't a control. */}
      <SectionHeading
        level={1}
        ref={title}
        tabIndex={-1}
        className="[&>h1]:outline-none"
      >
        Your address
      </SectionHeading>
      {step}
    </div>
  )
}
