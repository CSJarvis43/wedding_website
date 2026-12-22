import { useRef, useState, type FormEvent } from 'react'

import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { apiPost } from '@/lib/api'

type Field = 'first' | 'last'

const FIELDS = [
  {
    field: 'first',
    label: 'First name',
    name: 'given-name',
    missing: 'Enter your first name.',
  },
  {
    field: 'last',
    label: 'Last name',
    name: 'family-name',
    missing: 'Enter your last name.',
  },
] as const

// Signs a guest in by name. The typed names are PII: they live in this component and in the
// request body only. So it calls apiPost itself, since a mutation would cache them.
export function NameLookupForm({
  onRecognized,
}: {
  // The browser is now signed in. Also called if the form has gone by the time of the answer.
  onRecognized: () => Promise<void>
}) {
  const [values, setValues] = useState({ first: '', last: '' })
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [busy, setBusy] = useState(false)
  // Two clicks in one tick both come before `busy` renders.
  const sending = useRef(false)
  const inputs = useRef<Partial<Record<Field, HTMLInputElement | null>>>({})

  async function send() {
    sending.current = true
    setBusy(true)
    try {
      await apiPost('/api/household/lookup', {
        first_name: values.first.trim(),
        last_name: values.last.trim(),
      })
      await onRecognized()
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (sending.current) return
    const missing = FIELDS.filter(({ field }) => !values[field].trim())
    setErrors(
      Object.fromEntries(
        missing.map(({ field, missing }) => [field, missing] as const),
      ),
    )
    if (missing.length > 0) {
      inputs.current[missing[0].field]?.focus()
      return
    }
    void send()
  }

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
      <p>Tell us your name, so we know who&apos;s getting this gift.</p>
      <div className="flex flex-col gap-4 bg-apricot-wash p-4">
        {FIELDS.map(({ field, label, name }) => (
          <div key={field} className="flex min-w-0 flex-col gap-2">
            <Label htmlFor={`lookup-${field}`} className="text-terracotta-deep">
              {label}
            </Label>
            <Input
              ref={(element: HTMLInputElement | null) => {
                inputs.current[field] = element
              }}
              id={`lookup-${field}`}
              name={name}
              autoComplete={name}
              maxLength={100}
              required
              value={values[field]}
              onChange={(event) => {
                setValues({ ...values, [field]: event.target.value })
                setErrors({ ...errors, [field]: undefined })
              }}
              aria-invalid={errors[field] ? true : undefined}
              aria-describedby={
                errors[field] ? `lookup-${field}-error` : undefined
              }
            />
            {errors[field] ? (
              <ErrorNote id={`lookup-${field}-error`}>
                {errors[field]}
              </ErrorNote>
            ) : null}
          </div>
        ))}
      </div>
      <Button
        type="submit"
        className="self-start"
        disabled={busy}
        focusableWhenDisabled
      >
        {busy ? 'Looking…' : 'Find me'}
      </Button>
    </form>
  )
}
