import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useEffect, useRef, useState } from 'react'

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
import { HOUSEHOLD_ME_KEY, useHousehold } from '@/lib/useHousehold'
import { BLOCKED_MESSAGE, useNameLookup } from '@/lib/useNameLookup'

// Where a guest sends their mailing address. Without a personal link, they give their name first
// (the same lookup as the claim dialog, with the same access as the link). A stored address
// is never shown back (D8): the form always starts empty, and a note says one is on file.
export function AddressPage() {
  const queryClient = useQueryClient()
  const me = useHousehold()
  const [values, setValues] = useState<AddressFields>(EMPTY)
  const [errors, setErrors] = useState<AddressErrors>({})
  const [general, setGeneral] = useState(false)
  const [sent, setSent] = useState(false)
  // The household a send was refused for, because the cookie had moved on to another.
  const [refusedFor, setRefusedFor] = useState<number | null>(null)
  const thanks = useRef<HTMLHeadingElement>(null)
  // The same heading in every step but the thanks, so it can take focus as they change.
  const title = useRef<HTMLHeadingElement>(null)
  const refocusForm = useRef(false)

  const save = useMutation({
    mutationFn: (address: AddressFields & { household_id: number }) =>
      apiPut('/api/household/address', address),
    onSuccess: () => {
      setSent(true)
      void queryClient.invalidateQueries({ queryKey: HOUSEHOLD_ME_KEY })
    },
    onError: (error, { household_id }) => {
      if (isOtherHousehold(error)) {
        setRefusedFor(household_id)
        void queryClient.invalidateQueries({ queryKey: ['household'] })
        return
      }
      // The sign-in ended: the page asks for a name again.
      if (isUnauthorized(error)) {
        title.current?.focus()
        void resetHousehold(queryClient)
        return
      }
      const fieldErrors = serverFieldErrors(error)
      if (Object.keys(fieldErrors).length > 0) {
        setErrors(fieldErrors)
        focusFirstInvalid(fieldErrors)
      } else {
        setGeneral(true)
      }
    },
  })

  const lookup = useNameLookup({
    me,
    refused: isUnauthorized(save.error),
    onSignedIn: () => {
      save.reset()
      title.current?.focus()
    },
  })

  // Whoever gives their name next may be someone else, so what was typed goes at once.
  if (lookup.asking && values !== EMPTY) {
    setValues(EMPTY)
    setErrors({})
    setGeneral(false)
    setRefusedFor(null)
  }

  // Move focus to what just changed, so a screen reader or keyboard user isn't left behind.
  useEffect(() => {
    if (sent) thanks.current?.focus()
    else if (refocusForm.current) {
      refocusForm.current = false
      // No form if they have signed out since: the name lookup's title instead.
      const line1 = document.getElementById(INPUT_ID.line1)
      ;(line1 ?? title.current)?.focus()
    }
  }, [sent])

  function change(field: AddressField, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: undefined }))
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
    if (!me.data) return
    save.mutate({ ...result.address, household_id: me.data.id })
  }

  // Before the checks on `me`: once the address is saved, a failed refresh of `me` mustn't hide
  // the thanks, or the guest may send it again.
  if (sent) {
    return (
      <div className="flex max-w-[720px] flex-col items-start gap-6">
        <div>
          <h1 ref={thanks} tabIndex={-1} className="outline-none">
            Thank you!
          </h1>
          <div aria-hidden="true" className="mt-4 h-0.5 w-20 bg-marigold" />
        </div>
        <p>We&apos;ll mail your invitation there.</p>
        <Button
          variant="secondary"
          className="min-h-11"
          onClick={() => {
            refocusForm.current = true
            setValues(EMPTY)
            setErrors({})
            setGeneral(false)
            save.reset()
            setSent(false)
          }}
        >
          Send a different address
        </Button>
      </div>
    )
  }

  // No focus ring on the titles: they take focus, but aren't controls.
  const heading = (
    <SectionHeading
      level={1}
      ref={title}
      tabIndex={-1}
      className="[&>h1]:outline-none"
    >
      Your address
    </SectionHeading>
  )

  // Before `me.isPending`: asking /me again mustn't take away a name being typed.
  if (lookup.blocked || lookup.asking) {
    return (
      <div className="flex max-w-[720px] flex-col gap-6">
        {heading}
        {lookup.blocked ? (
          <ErrorNote role="alert">{BLOCKED_MESSAGE}</ErrorNote>
        ) : (
          <NameLookupForm
            intro="Tell us your name, so we know whose address this is."
            onRecognized={lookup.onRecognized}
          />
        )}
      </div>
    )
  }

  if (me.isPending) return <p className="text-ink-muted">Loading…</p>
  if (me.isError) {
    return (
      <div className="flex flex-col items-start gap-6">
        <ErrorNote>Couldn&apos;t load this page. Try again.</ErrorNote>
        <Button onClick={() => void me.refetch()}>Try again</Button>
      </div>
    )
  }

  return (
    <div className="flex max-w-[720px] flex-col gap-6">
      {heading}
      <p>Hi, {me.data.display_name}. Where should we send your invitation?</p>
      {me.data.has_address && (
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
        {refusedFor !== null && me.data.id !== refusedFor && (
          <ErrorNote role="alert">
            You&apos;re now signed in as {me.data.display_name}. Check
            that&apos;s right, then send again.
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
    </div>
  )
}
