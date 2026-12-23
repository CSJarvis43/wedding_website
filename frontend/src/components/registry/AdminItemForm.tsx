import { type FormEvent, type ReactNode, useId, useState } from 'react'

import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { TextButton } from '@/components/ui/text-link'
import { Textarea } from '@/components/ui/textarea'
import { MaybeSavedError } from '@/lib/lostAnswer'
import { ApiError } from '@/lib/api'
import {
  centsToDollars,
  dollarsToCents,
  type ItemErrors,
  type ItemFields,
  type ItemInput,
  validateItem,
} from '@/lib/registry'

const BLANK: ItemFields = {
  name: '',
  note: '',
  price: '',
  store_url: '',
  image_url: '',
  desired: '1',
}

function fieldsOf(item: ItemInput): ItemFields {
  return {
    name: item.name,
    note: item.note ?? '',
    price: centsToDollars(item.price_cents),
    store_url: item.store_url,
    image_url: item.image_url ?? '',
    desired: String(item.desired),
  }
}

// Only for fields that passed validateItem.
function inputOf(fields: ItemFields): ItemInput {
  return {
    name: fields.name.trim(),
    note: fields.note.trim() || null,
    price_cents: dollarsToCents(fields.price) ?? null,
    store_url: fields.store_url.trim(),
    image_url: fields.image_url.trim() || null,
    desired: Number(fields.desired),
  }
}

const LABELS: Record<keyof ItemFields, string> = {
  name: 'Name',
  note: 'Note',
  price: 'Price in dollars',
  store_url: 'Store link',
  image_url: 'Picture link',
  desired: 'How many',
}

// Marked in the label only: the server-error message keeps the plain names.
const OPTIONAL: (keyof ItemFields)[] = ['note', 'price', 'image_url']

const HELP: Partial<Record<keyof ItemFields, string>> = {
  image_url:
    "Paste a picture's web address. Without one, guests see a placeholder.",
}

// The form fields the server's 422 named. It calls the price `price_cents`.
function refusedFields(error: unknown): (keyof ItemFields)[] {
  if (!(error instanceof ApiError)) return []
  return error.fieldErrors
    .map(({ field }) => (field === 'price_cents' ? 'price' : field))
    .filter((field): field is keyof ItemFields => field in LABELS)
}

function serverMessage(error: unknown): string {
  const refused = refusedFields(error)
  if (refused.length > 0) {
    return `Check these fields: ${refused.map((f) => LABELS[f]).join(', ')}.`
  }
  if (error instanceof ApiError && error.detail) return error.detail
  if (error instanceof MaybeSavedError) return error.message
  return "Couldn't save the item. Try again."
}

export function AdminItemForm({
  labelledBy,
  focusId,
  initial,
  onSubmit,
  onCancel,
  submitLabel,
  pending,
  error,
}: {
  // The id of the heading that names the form.
  labelledBy: string
  // Lets the page move focus to the Name field or the submit button (useFocusRequest).
  focusId?: string
  initial?: ItemInput
  onSubmit: (input: ItemInput) => void
  onCancel?: () => void
  submitLabel: string
  pending: boolean
  error: unknown
}) {
  const id = useId()
  const [fields, setFields] = useState(() =>
    initial ? fieldsOf(initial) : BLANK,
  )
  const [errors, setErrors] = useState<ItemErrors>({})
  // A stale server answer would only confuse next to the form's own messages.
  const serverError = Object.keys(errors).length === 0 ? error : null
  const refused = refusedFields(serverError)
  const serverErrorId = `${id}-server-error`

  function submit(event: FormEvent) {
    event.preventDefault()
    // The button keeps focus while pending, so Enter can still reach the form.
    if (pending) return
    const found = validateItem(fields)
    setErrors(found)
    if (Object.keys(found).length === 0) onSubmit(inputOf(fields))
  }

  // What every control needs, with its help and then its error linked to it.
  function control(name: keyof ItemFields) {
    const errorId = errors[name]
      ? `${id}-${name}-error`
      : refused.includes(name)
        ? serverErrorId
        : undefined
    const describedBy = [HELP[name] && `${id}-${name}-help`, errorId]
      .filter(Boolean)
      .join(' ')
    return {
      id: `${id}-${name}`,
      value: fields[name],
      onChange: (event: { target: { value: string } }) =>
        setFields({ ...fields, [name]: event.target.value }),
      // Typing during a save would be thrown away. Read-only, so focus stays.
      readOnly: pending,
      'aria-disabled': pending || undefined,
      'aria-invalid': errorId ? true : undefined,
      'aria-describedby': describedBy || undefined,
    }
  }

  function field(name: keyof ItemFields, input: ReactNode) {
    const label = OPTIONAL.includes(name)
      ? `${LABELS[name]} (optional)`
      : LABELS[name]
    return (
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-${name}`}>{label}</Label>
        {input}
        {HELP[name] && (
          <p id={`${id}-${name}-help`} className="text-sm text-ink-muted">
            {HELP[name]}
          </p>
        )}
        {errors[name] && (
          <ErrorNote id={`${id}-${name}-error`} role="alert">
            {errors[name]}
          </ErrorNote>
        )}
      </div>
    )
  }

  return (
    <form
      noValidate
      aria-labelledby={labelledBy}
      className="max-w-[720px]"
      onSubmit={submit}
    >
      <div className="flex min-w-0 flex-col gap-4 [&_:is(input,textarea)[aria-disabled=true]]:cursor-not-allowed [&_:is(input,textarea)[aria-disabled=true]]:opacity-60">
        {field(
          'name',
          <Input
            {...control('name')}
            className="h-11"
            data-focus={focusId && `${focusId}-name`}
            maxLength={200}
            // Editing swaps a row for this form, which would otherwise drop the focus.
            autoFocus={initial !== undefined}
          />,
        )}
        {field('note', <Textarea {...control('note')} maxLength={1000} />)}
        {field(
          'store_url',
          <Input
            className="h-11"
            {...control('store_url')}
            inputMode="url"
            maxLength={2000}
          />,
        )}
        {field(
          'image_url',
          <Input
            className="h-11"
            {...control('image_url')}
            inputMode="url"
            maxLength={2000}
          />,
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {field(
            'price',
            <Input
              className="h-11"
              {...control('price')}
              inputMode="decimal"
            />,
          )}
          {field(
            'desired',
            <Input
              className="h-11"
              {...control('desired')}
              inputMode="numeric"
            />,
          )}
        </div>
        {serverError != null && (
          <ErrorNote id={serverErrorId} role="alert">
            {serverMessage(serverError)}
          </ErrorNote>
        )}
        <div className="flex flex-wrap items-center gap-4">
          <Button
            type="submit"
            size="sm"
            data-focus={focusId && `${focusId}-submit`}
            pending={pending}
          >
            {submitLabel}
          </Button>
          {/* The request can't be recalled, so don't offer to. */}
          {onCancel && (
            <TextButton disabled={pending} onClick={onCancel}>
              Cancel
            </TextButton>
          )}
        </div>
      </div>
    </form>
  )
}
