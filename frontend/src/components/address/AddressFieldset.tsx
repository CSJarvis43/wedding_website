import { cn } from 'cn'
import { ChevronDownIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { ErrorNote } from '@/components/ui/error-note'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { INPUT_ID } from '@/lib/addressForm'
import type {
  AddressErrors,
  AddressField,
  AddressFields,
} from '@/lib/addressRules'
import { US_MILITARY, US_STATES, US_TERRITORIES } from '@/lib/usStates'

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

// A native select, so phones show their own picker and autofill can choose the state. Styled
// to match the Select trigger (52px, field border, square, chevron).
function StateSelect({
  autoComplete,
  value,
  onChange,
  invalid,
  describedBy,
  held,
}: {
  autoComplete: string
  value: string
  onChange: (value: string) => void
  invalid: boolean
  describedBy?: string
  held?: boolean
}) {
  return (
    <div className="relative">
      <select
        id={INPUT_ID.state}
        name="state"
        autoComplete={autoComplete}
        required
        value={value}
        // A select has no readOnly: a held one ignores the choice, and React puts it back.
        onChange={(event) => {
          if (!held) onChange(event.target.value)
        }}
        aria-disabled={held || undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className="h-[52px] w-full appearance-none border border-field-border bg-surface pr-10 pl-4 text-base text-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-invalid:border-destructive"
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

// The fields of a mailing address, for the guest's form and the admin's.
export function AddressFieldset({
  values,
  errors,
  onChange,
  autofill = true,
  narrow = false,
  held = false,
}: {
  values: AddressFields
  errors: AddressErrors
  onChange: (field: AddressField, value: string) => void
  // Off where the browser would offer the wrong person's address.
  autofill?: boolean
  // For a narrow column: city on its own row at every width.
  narrow?: boolean
  // A save is out: the fields refuse edits, but keep focus, which `disabled` would drop.
  held?: boolean
}) {
  const hint = (token: string) => (autofill ? token : 'off')
  const describedBy = (field: AddressField) =>
    errors[field] ? `${INPUT_ID[field]}-error` : undefined

  const hold = {
    readOnly: held,
    'aria-disabled': held || undefined,
    className: 'aria-disabled:cursor-not-allowed aria-disabled:opacity-60',
  }

  return (
    <fieldset className="flex flex-col gap-5">
      <legend className="sr-only">Mailing address</legend>
      <Field field="line1" label="Street address" error={errors.line1}>
        <Input
          {...hold}
          id={INPUT_ID.line1}
          name="line1"
          autoComplete={hint('address-line1')}
          required
          value={values.line1}
          onChange={(e) => onChange('line1', e.target.value)}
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
          {...hold}
          id={INPUT_ID.line2}
          name="line2"
          autoComplete={hint('address-line2')}
          value={values.line2}
          onChange={(e) => onChange('line2', e.target.value)}
          aria-invalid={errors.line2 ? true : undefined}
          aria-describedby={describedBy('line2')}
        />
      </Field>
      {/* City has its own row on phones; all three share one from 640px, unless `narrow`.
          `items-start` keeps an error under one field from stretching its neighbours. */}
      <div
        className={cn(
          'grid grid-cols-2 items-start gap-5',
          !narrow && 'sm:grid-cols-3',
        )}
      >
        <Field
          field="city"
          label="City"
          error={errors.city}
          className={cn('col-span-2', !narrow && 'sm:col-span-1')}
        >
          <Input
            {...hold}
            id={INPUT_ID.city}
            name="city"
            autoComplete={hint('address-level2')}
            required
            value={values.city}
            onChange={(e) => onChange('city', e.target.value)}
            aria-invalid={errors.city ? true : undefined}
            aria-describedby={describedBy('city')}
          />
        </Field>
        <Field field="state" label="State" error={errors.state}>
          <StateSelect
            autoComplete={hint('address-level1')}
            value={values.state}
            onChange={(value) => onChange('state', value)}
            invalid={Boolean(errors.state)}
            describedBy={describedBy('state')}
            held={held}
          />
        </Field>
        <Field field="zip" label="ZIP code" error={errors.zip}>
          <Input
            {...hold}
            id={INPUT_ID.zip}
            name="zip"
            autoComplete={hint('postal-code')}
            inputMode="numeric"
            required
            value={values.zip}
            onChange={(e) => onChange('zip', e.target.value)}
            aria-invalid={errors.zip ? true : undefined}
            aria-describedby={describedBy('zip')}
          />
        </Field>
      </div>
    </fieldset>
  )
}
