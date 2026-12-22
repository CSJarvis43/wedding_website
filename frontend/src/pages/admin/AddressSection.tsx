import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useEffect, useRef, useState } from 'react'

import { AddressFieldset } from '@/components/address/AddressFieldset'
import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { Note } from '@/components/ui/note'
import { TextButton } from '@/components/ui/text-link'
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
import { ApiError, apiPut } from '@/lib/api'
import { useLoginRedirect } from '@/lib/useLoginRedirect'

import { useFocusRequest } from './useFocusRequest'
import { useHoldNavigation } from './useHoldNavigation'

export type Address = {
  line1: string
  line2: string | null
  city: string
  state: string
  zip: string
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

const toFields = (address: Address): AddressFields => ({
  ...address,
  line2: address.line2 ?? '',
})

const hasStatus = (error: unknown, status: number) =>
  error instanceof ApiError && error.status === status

// What to say about a failed save. Nothing when the fields say it, or on a 401, which leaves
// for the login page.
function failureMessage(error: unknown): string | null {
  if (!error || hasStatus(error, 401)) return null
  if (hasStatus(error, 404)) return 'That household is no longer on the list.'
  if (Object.keys(serverFieldErrors(error)).length > 0) return null
  return "Couldn't save the address. Try again."
}

// `current` is the address the page shows. The form follows it until the admin edits or saves,
// so an old cached one is replaced when the newer one arrives, and typing never is.
function AddressForm({
  id,
  current,
  onSaved,
  onClose,
}: {
  id: string
  current: AddressFields
  onSaved: () => void
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  // Null until the admin edits or saves.
  const [draft, setDraft] = useState<AddressFields | null>(null)
  const values = draft ?? current
  const [errors, setErrors] = useState<AddressErrors>({})
  // Two submits in one tick both come before `isPending` renders.
  const sending = useRef(false)
  const householdKey = ['admin', 'household', id]
  // Not only this household: the list says who has an address.
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: householdKey }),
      queryClient.invalidateQueries({ queryKey: ['admin', 'households'] }),
    ])
  const save = useMutation({
    // Offline, fail at once rather than queue and send after the admin has moved on.
    networkMode: 'always',
    // One at a time per household: a save left behind mustn't land after a newer one.
    scope: { id: `household-address-${id}` },
    mutationFn: (address: AddressFields) =>
      apiPut(`/api/admin/households/${id}/address`, address),
    onSuccess: async (_, address) => {
      // A read begun before the save would put the old address back.
      await queryClient.cancelQueries({ queryKey: householdKey })
      // Put it on the page here, since reading it back can fail.
      queryClient.setQueryData<{
        address: Address | null
        address_submitted_at: string | null
      }>(
        householdKey,
        (household) =>
          household && {
            ...household,
            address: { ...address, line2: address.line2 || null },
            address_submitted_at: new Date().toISOString(),
          },
      )
      // Not awaited: a read can retry for seconds, or wait for the browser to come online.
      void refresh()
    },
    onError: (error) => {
      // A lost answer may still have saved the change.
      if (!hasStatus(error, 401) && !hasStatus(error, 422)) void refresh()
    },
    onSettled: () => {
      sending.current = false
    },
  })

  useLoginRedirect(save.error)
  const { held, leave, leaveButton } = useHoldNavigation(
    sending,
    save.status,
    onSaved,
  )
  const failure = failureMessage(save.error)

  useEffect(() => {
    document.getElementById(INPUT_ID.line1)?.focus()
  }, [])

  function change(field: AddressField, value: string) {
    setDraft({ ...values, [field]: value })
    setErrors((current) => ({ ...current, [field]: undefined }))
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (sending.current) return
    save.reset()
    setDraft(values)
    const { address, errors: found } = validateAddress(values)
    setErrors(found)
    if (address === null) {
      focusFirstInvalid(found)
      return
    }
    // An untouched form has nothing to save, and sending it would move the date. Once it's
    // edited or submitted, it's always sent: the page may not show what is stored. So is an
    // untouched one after a lost answer, until a read succeeds.
    if (
      draft === null &&
      !queryClient.getQueryState(householdKey)?.isInvalidated
    ) {
      onClose()
      return
    }
    sending.current = true
    save.mutate(address, {
      // Here rather than on the mutation, so it doesn't run once the form is gone: another
      // household's form has fields with the same ids.
      onError: (error) => {
        const fieldErrors = serverFieldErrors(error)
        setErrors(fieldErrors)
        focusFirstInvalid(fieldErrors)
      },
    })
  }

  return (
    <form noValidate onSubmit={onSubmit} className="mt-4 flex flex-col gap-5">
      {/* Autofill off: the browser would offer the admin's own address. */}
      <AddressFieldset
        values={values}
        errors={errors}
        onChange={change}
        autofill={false}
        narrow
        held={save.isPending}
      />
      {failure && <ErrorNote role="alert">{failure}</ErrorNote>}
      {/* Always rendered, so the note is announced when it appears. */}
      <div role="status" className="empty:-mt-5">
        {held && (
          <Note>
            <p>
              Saving the address. You&apos;ll leave this page when it&apos;s
              done.
            </p>
            <TextButton
              ref={leaveButton}
              className="text-terracotta-deep"
              onClick={leave}
            >
              Leave without waiting
            </TextButton>
          </Note>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button
          type="submit"
          size="sm"
          disabled={save.isPending}
          focusableWhenDisabled
        >
          {save.isPending ? 'Saving…' : 'Save address'}
        </Button>
        {/* It never has focus while a save is out, so it can take `disabled`. */}
        <TextButton disabled={save.isPending} onClick={onClose}>
          Cancel
        </TextButton>
      </div>
    </form>
  )
}

// A household's mailing address, and the form that enters or replaces it. Render it with a
// `key` per household, so that an open form can't carry over to another one.
export function AddressSection({
  id,
  address,
  submittedAt,
}: {
  id: string
  address: Address | null
  submittedAt: string | null
}) {
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState(false)
  const focus = useFocusRequest(false)

  function close() {
    setOpen(false)
    focus('address-open')
  }

  return (
    <section aria-labelledby="address-heading">
      <h2 id="address-heading" className="text-2xl">
        Address
      </h2>
      {address ? (
        <address className="mt-3 break-words text-ink not-italic">
          <div>{address.line1}</div>
          {address.line2 && <div>{address.line2}</div>}
          <div>
            {address.city}, {address.state} {address.zip}
          </div>
          {submittedAt && (
            <div className="mt-2 text-ink-muted">
              Updated {formatDate(submittedAt)}
            </div>
          )}
        </address>
      ) : (
        <p className="mt-3 text-ink-muted">No address yet</p>
      )}

      {/* Always rendered, so the text is announced when it appears. */}
      <p role="status" className="mt-2 text-ink-muted empty:mt-0">
        {saved ? 'Address saved' : ''}
      </p>

      {open ? (
        <AddressForm
          id={id}
          current={address ? toFields(address) : EMPTY}
          onSaved={() => {
            setSaved(true)
            close()
          }}
          onClose={close}
        />
      ) : (
        <Button
          variant="secondary"
          size="sm"
          data-focus="address-open"
          className="mt-3"
          onClick={() => {
            setSaved(false)
            setOpen(true)
          }}
        >
          {address ? 'Replace address' : 'Enter address'}
        </Button>
      )}
    </section>
  )
}
