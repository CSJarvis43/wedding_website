import { useState } from 'react'

import { Checkbox } from '@/components/ui/checkbox'

import { FormDialog, TextField } from './FormDialog'
import { rejectedFields, useHouseholdWrite, writeError } from './householdApi'

const FIELDS = [
  'first_name',
  'last_name',
  'nickname',
  'email',
  'phone',
] as const
type Field = (typeof FIELDS)[number]

const LABELS: Record<Field, string> = {
  first_name: 'First name',
  last_name: 'Last name',
  nickname: 'Nickname (optional)',
  email: 'Email (optional)',
  phone: 'Phone (optional)',
}

// What to say when the server rejects a field.
const SERVER_MESSAGE: Record<Field, string> = {
  first_name: 'Check the first name.',
  last_name: 'Check the last name.',
  nickname: 'Check the nickname.',
  email: 'Check the email address.',
  phone: 'Check the phone number.',
}

const REQUIRED: Partial<Record<Field, string>> = {
  first_name: 'Enter a first name.',
  last_name: 'Enter a last name.',
}

const inputId = (field: Field) => `guest-${field}`

export type GuestInput = {
  first_name: string
  last_name: string
  nickname: string | null
  email: string | null
  phone: string | null
  maybe: boolean
}

export function GuestForm({
  title,
  initial,
  save,
  onDone,
  onClose,
}: {
  title: string
  initial?: GuestInput & { added_by_household?: boolean }
  // An edit is given only the fields the admin edited.
  save: (input: Partial<GuestInput>) => Promise<unknown>
  onDone: () => void
  onClose: () => void
}) {
  const [values, setValues] = useState<Record<Field, string>>({
    first_name: initial?.first_name ?? '',
    last_name: initial?.last_name ?? '',
    nickname: initial?.nickname ?? '',
    email: initial?.email ?? '',
    phone: initial?.phone ?? '',
  })
  const [maybe, setMaybe] = useState(initial?.maybe ?? false)
  const [missing, setMissing] = useState<Field[]>([])
  // Fields the admin has edited, even back to what they were: after a lost answer the server
  // may not hold what this form opened with.
  const [edited, setEdited] = useState<ReadonlySet<keyof GuestInput>>(new Set())
  const write = useHouseholdWrite(save, onDone)
  const rejected = rejectedFields(write.error)

  const submit = () => {
    const blank = FIELDS.filter(
      (field) => REQUIRED[field] && !values[field].trim(),
    )
    setMissing(blank)
    if (blank.length > 0) {
      document.getElementById(inputId(blank[0]))?.focus()
      return
    }
    const input: GuestInput = {
      first_name: values.first_name,
      last_name: values.last_name,
      // A blank one clears what's stored.
      nickname: values.nickname.trim() || null,
      email: values.email.trim() || null,
      phone: values.phone.trim() || null,
      maybe,
    }
    if (!initial) {
      write.mutate(input)
      return
    }
    // Only those, so a form opened before another change can't write the old values back.
    if (edited.size === 0) {
      onClose()
      return
    }
    write.mutate(
      Object.fromEntries([...edited].map((field) => [field, input[field]])),
    )
  }

  return (
    <FormDialog
      title={title}
      submitLabel="Save"
      pending={write.isPending}
      error={writeError(write.error)}
      onSubmit={submit}
      onClose={onClose}
    >
      {FIELDS.map((field) => (
        <TextField
          key={field}
          id={inputId(field)}
          label={LABELS[field]}
          type={
            field === 'email' ? 'email' : field === 'phone' ? 'tel' : 'text'
          }
          value={values[field]}
          held={write.isPending}
          onChange={(value) => {
            setValues((v) => ({ ...v, [field]: value }))
            setEdited((set) => new Set(set).add(field))
          }}
          error={
            missing.includes(field)
              ? REQUIRED[field]
              : rejected.includes(field)
                ? SERVER_MESSAGE[field]
                : undefined
          }
        />
      ))}
      {/* A plus-one the household added is already invited. */}
      {!initial?.added_by_household && (
        <Checkbox
          checked={maybe}
          aria-disabled={write.isPending}
          onCheckedChange={(checked) => {
            setMaybe(checked)
            setEdited((set) => new Set(set).add('maybe'))
          }}
        >
          Maybe (not invited yet)
        </Checkbox>
      )}
    </FormDialog>
  )
}
