import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useEffect, useRef, useState } from 'react'

import { AddressFieldset } from '@/components/address/AddressFieldset'
import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { TextButton } from '@/components/ui/text-link'
import {
  EMPTY,
  focusFirstInvalid,
  INPUT_ID,
  serverFieldErrors,
} from '@/lib/addressForm'
import {
  ADDRESS_FIELDS,
  type AddressErrors,
  type AddressField,
  type AddressFields,
  validateAddress,
} from '@/lib/addressRules'
import { ApiError, apiPut } from '@/lib/api'
import { useLoginRedirect } from '@/lib/useLoginRedirect'

import { useFocusRequest } from './useFocusRequest'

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

const sameAddress = (a: AddressFields, b: AddressFields) =>
  ADDRESS_FIELDS.every((field) => a[field] === b[field])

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

// `opened` is the stored address as it was when the form opened: a later refetch doesn't
// replace what the admin is editing. `current` is the one the page shows now.
function AddressForm({
  id,
  opened,
  current,
  onSaved,
  onClose,
}: {
  id: string
  opened: AddressFields
  current: AddressFields | null
  onSaved: () => void
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [values, setValues] = useState(opened)
  const [errors, setErrors] = useState<AddressErrors>({})
  // Two submits in one tick both come before `isPending` renders.
  const sending = useRef(false)
  // A save from this form failed in a way that doesn't say whether it was stored.
  const maybeSaved = useRef(false)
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
      // Awaited, so the save stays pending until the page has been read again.
      await refresh()
    },
    onError: (error) => {
      // A lost answer may still have saved the change. Not awaited: the error shows at once.
      if (!hasStatus(error, 401) && !hasStatus(error, 422)) void refresh()
      if (!(error instanceof ApiError && error.status < 500)) {
        maybeSaved.current = true
      }
      const fieldErrors = serverFieldErrors(error)
      setErrors(fieldErrors)
      focusFirstInvalid(fieldErrors)
    },
    onSettled: () => {
      sending.current = false
    },
  })

  useLoginRedirect(save.error)
  const failure = failureMessage(save.error)

  useEffect(() => {
    document.getElementById(INPUT_ID.line1)?.focus()
  }, [])

  function change(field: AddressField, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: undefined }))
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (sending.current) return
    save.reset()
    const { address, errors: found } = validateAddress(values)
    setErrors(found)
    if (address === null) {
      focusFirstInvalid(found)
      return
    }
    // Nothing to save: unedited, still what is stored, and no earlier save left in doubt.
    // Sending it anyway would move the date.
    if (
      !maybeSaved.current &&
      sameAddress(address, opened) &&
      current !== null &&
      sameAddress(address, current)
    ) {
      onClose()
      return
    }
    sending.current = true
    save.mutate(address, { onSuccess: onSaved })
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
  const [opened, setOpened] = useState<AddressFields | null>(null)
  const [saved, setSaved] = useState(false)
  const focus = useFocusRequest(false)

  function close() {
    setOpened(null)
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

      {opened ? (
        <AddressForm
          id={id}
          opened={opened}
          current={address && toFields(address)}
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
            setOpened(address ? toFields(address) : EMPTY)
          }}
        >
          {address ? 'Replace address' : 'Enter address'}
        </Button>
      )}
    </section>
  )
}
