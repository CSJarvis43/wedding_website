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
// replace what the admin is editing.
function AddressForm({
  id,
  opened,
  onSaved,
  onClose,
}: {
  id: string
  opened: AddressFields
  onSaved: () => void
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [values, setValues] = useState(opened)
  const [errors, setErrors] = useState<AddressErrors>({})
  // Two submits in one tick both come before `isPending` renders.
  const sending = useRef(false)
  const save = useMutation({
    // Offline, fail at once rather than queue and send after the admin has moved on.
    networkMode: 'always',
    mutationFn: (address: AddressFields) =>
      apiPut(`/api/admin/households/${id}/address`, address),
    // Returned, so the save stays pending until the page has the new address.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['admin', 'household', id],
        }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'households'] }),
      ]),
    onError: (error) => {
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
    // Nothing to save. Sending it anyway could undo a newer change, and would move the date.
    if (ADDRESS_FIELDS.every((field) => address[field] === opened[field])) {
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
              Submitted {formatDate(submittedAt)}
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
            setOpened(
              address ? { ...address, line2: address.line2 ?? '' } : EMPTY,
            )
          }}
        >
          {address ? 'Replace address' : 'Enter address'}
        </Button>
      )}
    </section>
  )
}
