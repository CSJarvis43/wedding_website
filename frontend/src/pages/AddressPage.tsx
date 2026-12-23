import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useEffect, useRef, useState } from 'react'

import { AddressFieldset } from '@/components/address/AddressFieldset'
import { SectionHeading } from '@/components/layout/SectionHeading'
import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { Note } from '@/components/ui/note'
import { ApiError, apiPut } from '@/lib/api'
import { isOtherHousehold } from '@/lib/household'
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

function SignedOut() {
  return (
    <p className="max-w-prose">
      Open the personal link we sent you to continue.
    </p>
  )
}

// Where a guest sends their mailing address (opened from their address link). A stored address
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
      const fieldErrors = serverFieldErrors(error)
      if (Object.keys(fieldErrors).length > 0) {
        setErrors(fieldErrors)
        focusFirstInvalid(fieldErrors)
      } else if (!(error instanceof ApiError && error.status === 401)) {
        setGeneral(true)
      }
    },
  })

  // Move focus to what just changed, so a screen reader or keyboard user isn't left behind.
  useEffect(() => {
    if (sent) thanks.current?.focus()
    else if (refocusForm.current) {
      refocusForm.current = false
      document.getElementById(INPUT_ID.line1)?.focus()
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
          <h1 ref={thanks} tabIndex={-1}>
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

  if (me.isPending) return <p className="text-ink-muted">Loading…</p>
  if (
    (me.error instanceof ApiError && me.error.status === 401) ||
    (save.error instanceof ApiError && save.error.status === 401)
  ) {
    return <SignedOut />
  }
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
      <SectionHeading level={1}>Your address</SectionHeading>
      <p className="min-w-0 self-stretch wrap-anywhere">
        Hi, {me.data.display_name}. Where should we send your invitation?
      </p>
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
