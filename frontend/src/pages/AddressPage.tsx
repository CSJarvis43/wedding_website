import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronDownIcon } from 'lucide-react'
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'

import { SectionHeading } from '@/components/layout/SectionHeading'
import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Note } from '@/components/ui/note'
import { ApiError, apiPut } from '@/lib/api'
import {
  ADDRESS_FIELDS,
  type AddressErrors,
  type AddressField,
  type AddressFields,
  validateAddress,
} from '@/lib/addressRules'
import { HOUSEHOLD_ME_KEY, useHousehold } from '@/lib/useHousehold'
import { US_MILITARY, US_STATES, US_TERRITORIES } from '@/lib/usStates'

const EMPTY: AddressFields = {
  line1: '',
  line2: '',
  city: '',
  state: '',
  zip: '',
}

const INPUT_ID: Record<AddressField, string> = {
  line1: 'address-line1',
  line2: 'address-line2',
  city: 'address-city',
  state: 'address-state',
  zip: 'address-zip',
}

// What to say when the server rejects a field the browser's own checks let through.
const SERVER_MESSAGE: Record<AddressField, string> = {
  line1: 'Check your street address.',
  line2: 'Check your apartment, suite or unit.',
  city: 'Check your city.',
  state: 'Choose your state.',
  zip: 'Enter a ZIP like 80513 or 80513-1234.',
}

function isField(name: string): name is AddressField {
  return (ADDRESS_FIELDS as readonly string[]).includes(name)
}

function focusFirstInvalid(errors: AddressErrors) {
  const first = ADDRESS_FIELDS.find((field) => errors[field])
  if (first) document.getElementById(INPUT_ID[first])?.focus()
}

function Field({
  field,
  label,
  error,
  children,
  className,
}: {
  field: AddressField
  label: string
  error?: string
  children: ReactNode
  className?: string
}) {
  return (
    <div className={`flex min-w-0 flex-col gap-2 ${className ?? ''}`}>
      <Label htmlFor={INPUT_ID[field]}>{label}</Label>
      {children}
      {error && <ErrorNote id={`${INPUT_ID[field]}-error`}>{error}</ErrorNote>}
    </div>
  )
}

function SignedOut() {
  return (
    <p className="max-w-prose">
      Open the personal link we sent you to continue.
    </p>
  )
}

// A native select, so phones show their own picker and autofill can choose the state. Styled
// to match the Select trigger (52px, field border, square, chevron).
function StateSelect({
  value,
  onChange,
  invalid,
  describedBy,
}: {
  value: string
  onChange: (value: string) => void
  invalid: boolean
  describedBy?: string
}) {
  return (
    <div className="relative">
      <select
        id={INPUT_ID.state}
        name="state"
        autoComplete="address-level1"
        required
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className="h-[52px] w-full appearance-none border border-field-border bg-surface pr-10 pl-4 text-base text-ink aria-invalid:border-destructive"
      >
        <option value="">Choose…</option>
        {US_STATES.map((region) => (
          <option key={region.code} value={region.code}>
            {region.name}
          </option>
        ))}
        <optgroup label="Territories">
          {US_TERRITORIES.map((region) => (
            <option key={region.code} value={region.code}>
              {region.name}
            </option>
          ))}
        </optgroup>
        <optgroup label="Military mail">
          {US_MILITARY.map((region) => (
            <option key={region.code} value={region.code}>
              {region.name} ({region.code})
            </option>
          ))}
        </optgroup>
      </select>
      <ChevronDownIcon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2 text-ink-muted"
      />
    </div>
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
  const thanks = useRef<HTMLHeadingElement>(null)
  const refocusForm = useRef(false)

  const save = useMutation({
    mutationFn: (address: AddressFields) =>
      apiPut('/api/household/address', address),
    onSuccess: () => {
      setSent(true)
      void queryClient.invalidateQueries({ queryKey: HOUSEHOLD_ME_KEY })
    },
    onError: (error) => {
      const fieldErrors: AddressErrors = {}
      if (error instanceof ApiError && error.status === 422) {
        for (const { field } of error.fieldErrors) {
          if (isField(field)) fieldErrors[field] = SERVER_MESSAGE[field]
        }
      }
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
    setGeneral(false)
    const result = validateAddress(values)
    setErrors(result.errors)
    if (result.address === null) {
      focusFirstInvalid(result.errors)
      return
    }
    save.mutate(result.address)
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

  const describedBy = (field: AddressField) =>
    errors[field] ? `${INPUT_ID[field]}-error` : undefined

  return (
    <div className="flex max-w-[720px] flex-col gap-6">
      <SectionHeading level={1}>Your address</SectionHeading>
      <p>Hi, {me.data.display_name}. Where should we send your invitation?</p>
      {me.data.has_address && (
        <Note>
          We already have an address for you. Send a new one only if it has
          changed.
        </Note>
      )}

      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-6">
        <fieldset className="flex flex-col gap-5">
          <legend className="sr-only">Mailing address</legend>
          <Field field="line1" label="Street address" error={errors.line1}>
            <Input
              id={INPUT_ID.line1}
              name="line1"
              autoComplete="address-line1"
              required
              value={values.line1}
              onChange={(e) => change('line1', e.target.value)}
              aria-invalid={errors.line1 ? true : undefined}
              aria-describedby={describedBy('line1')}
            />
          </Field>
          <Field
            field="line2"
            label="Apartment, suite or unit (optional)"
            error={errors.line2}
          >
            <Input
              id={INPUT_ID.line2}
              name="line2"
              autoComplete="address-line2"
              value={values.line2}
              onChange={(e) => change('line2', e.target.value)}
              aria-invalid={errors.line2 ? true : undefined}
              aria-describedby={describedBy('line2')}
            />
          </Field>
          {/* City has its own row on phones; all three share one from 640px. `items-start`
              keeps an error under one field from stretching its neighbours. */}
          <div className="grid grid-cols-2 items-start gap-5 sm:grid-cols-3">
            <Field
              field="city"
              label="City"
              error={errors.city}
              className="col-span-2 sm:col-span-1"
            >
              <Input
                id={INPUT_ID.city}
                name="city"
                autoComplete="address-level2"
                required
                value={values.city}
                onChange={(e) => change('city', e.target.value)}
                aria-invalid={errors.city ? true : undefined}
                aria-describedby={describedBy('city')}
              />
            </Field>
            <Field field="state" label="State" error={errors.state}>
              <StateSelect
                value={values.state}
                onChange={(value) => change('state', value)}
                invalid={Boolean(errors.state)}
                describedBy={describedBy('state')}
              />
            </Field>
            <Field field="zip" label="ZIP code" error={errors.zip}>
              <Input
                id={INPUT_ID.zip}
                name="zip"
                autoComplete="postal-code"
                inputMode="numeric"
                required
                value={values.zip}
                onChange={(e) => change('zip', e.target.value)}
                aria-invalid={errors.zip ? true : undefined}
                aria-describedby={describedBy('zip')}
              />
            </Field>
          </div>
        </fieldset>

        {general && (
          <ErrorNote role="alert">Something went wrong. Try again.</ErrorNote>
        )}
        <div>
          <Button type="submit" disabled={save.isPending}>
            Send address
          </Button>
        </div>
      </form>
    </div>
  )
}
