import { useEffect, useState } from 'react'

import { AddressFieldset } from '@/components/address/AddressFieldset'
import { Button } from '@/components/ui/button'
import { TextButton } from '@/components/ui/text-link'
import { EMPTY, INPUT_ID } from '@/lib/addressForm'
import type { AddressField, AddressFields } from '@/lib/addressRules'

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

// `opened` is the stored address as it was when the form opened: a later refetch doesn't
// replace what the admin is editing.
function AddressForm({
  opened,
  onClose,
}: {
  opened: AddressFields
  onClose: () => void
}) {
  const [values, setValues] = useState(opened)

  useEffect(() => {
    document.getElementById(INPUT_ID.line1)?.focus()
  }, [])

  function change(field: AddressField, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
  }

  return (
    <form
      noValidate
      onSubmit={(event) => event.preventDefault()}
      className="mt-4 flex flex-col gap-5"
    >
      {/* Autofill off: the browser would offer the admin's own address. */}
      <AddressFieldset
        values={values}
        errors={{}}
        onChange={change}
        autofill={false}
        narrow
      />
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <TextButton onClick={onClose}>Cancel</TextButton>
      </div>
    </form>
  )
}

// A household's mailing address, and the form that enters or replaces it. Render it with a
// `key` per household, so that an open form can't carry over to another one.
export function AddressSection({
  address,
  submittedAt,
}: {
  address: Address | null
  submittedAt: string | null
}) {
  const [opened, setOpened] = useState<AddressFields | null>(null)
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

      {opened ? (
        <AddressForm opened={opened} onClose={close} />
      ) : (
        <Button
          variant="secondary"
          size="sm"
          data-focus="address-open"
          className="mt-3"
          onClick={() =>
            setOpened(
              address ? { ...address, line2: address.line2 ?? '' } : EMPTY,
            )
          }
        >
          {address ? 'Replace address' : 'Enter address'}
        </Button>
      )}
    </section>
  )
}
