import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'

import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { TextButton } from '@/components/ui/text-link'
import { ApiError, apiPost } from '@/lib/api'

type Field = 'first' | 'last'

type Choice = { id: number; display_name: string }

// Wording of our own: what the server says about these isn't the guest's to fix.
const FAILURES: Record<number, string> = {
  422: 'Check both names and try again.',
  429: 'Too many attempts. Please try again later.',
}

function messageFor(error: unknown): string {
  if (error instanceof ApiError) {
    // The server's own words for no match: contact the couple.
    if (error.status === 404 && error.detail) return error.detail
    if (FAILURES[error.status]) return FAILURES[error.status]
  }
  return 'Something went wrong. Try again.'
}

// The joined radio segments, restyled as a stacked list in sentence case.
const choiceClass =
  'h-auto min-h-[52px] flex-none justify-start py-3 text-left text-base font-normal tracking-normal! normal-case not-first:-mt-px not-first:ml-0'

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
  intro,
  onRecognized,
}: {
  // Why the name is needed.
  intro: string
  // The browser is now signed in. Also called if the form has gone by the time of the answer.
  onRecognized: () => Promise<void>
}) {
  const [values, setValues] = useState({ first: '', last: '' })
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [busy, setBusy] = useState(false)
  // Two clicks in one tick both come before `busy` renders.
  const sending = useRef(false)
  const inputs = useRef<Partial<Record<Field, HTMLInputElement | null>>>({})
  const [failure, setFailure] = useState<string | null>(null)
  // The households to pick from, when the name matched several.
  const [choices, setChoices] = useState<Choice[] | null>(null)
  const [chosen, setChosen] = useState<number | null>(null)
  const firstChoice = useRef<HTMLSpanElement>(null)
  const choicesForm = useRef<HTMLFormElement>(null)
  const goneBack = useRef(false)

  // A layout effect: focus must never be lost in between. When the browser reports that, Base
  // UI's dialog takes the focus itself, and does so again a frame later.
  useLayoutEffect(() => {
    if (!choices) {
      if (goneBack.current) inputs.current.first?.focus()
      return
    }
    // Base UI numbers the radios in a render after this effect. Focused before then, none of
    // them gets the tab stop and the first arrow key does nothing. A microtask runs after it,
    // so the form holds the focus until then.
    choicesForm.current?.focus()
    let gone = false
    queueMicrotask(() => {
      if (!gone) firstChoice.current?.focus()
    })
    return () => {
      gone = true
    }
  }, [choices])

  async function send(householdId?: number) {
    sending.current = true
    setBusy(true)
    setFailure(null)
    try {
      const several = await apiPost<{ choices: Choice[] } | undefined>(
        '/api/household/lookup',
        {
          first_name: values.first.trim(),
          last_name: values.last.trim(),
          household_id: householdId,
        },
      )
      if (several) {
        setChoices(several.choices)
        setChosen(null)
      } else {
        await onRecognized()
      }
    } catch (error) {
      setFailure(messageFor(error))
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (sending.current) return
    if (choices) {
      if (chosen === null) setFailure('Choose your household')
      else void send(chosen)
      return
    }
    setFailure(null)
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

  const problem = failure ? <ErrorNote role="alert">{failure}</ErrorNote> : null
  const submit = (label: string) => (
    <Button
      type="submit"
      className="self-start"
      pending={busy}
      pendingLabel="Looking…"
    >
      {label}
    </Button>
  )

  if (choices) {
    return (
      <form
        ref={choicesForm}
        tabIndex={-1}
        noValidate
        onSubmit={onSubmit}
        className="flex flex-col gap-5"
      >
        <RadioGroup
          legend="Which household are you in?"
          className="flex-col"
          value={chosen}
          onValueChange={(value) => {
            setChosen(value as number)
            setFailure(null)
          }}
        >
          {choices.map((choice, index) => (
            <RadioGroupItem
              key={choice.id}
              ref={index === 0 ? firstChoice : undefined}
              value={choice.id}
              className={choiceClass}
            >
              <span className="min-w-0 wrap-anywhere">
                {choice.display_name}
              </span>
            </RadioGroupItem>
          ))}
        </RadioGroup>
        {problem}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {submit('Continue')}
          <TextButton
            onClick={() => {
              // Not while a choice is on its way: it would sign them in all the same.
              if (sending.current) return
              goneBack.current = true
              setFailure(null)
              setChoices(null)
            }}
          >
            That&apos;s not me
          </TextButton>
        </div>
      </form>
    )
  }

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
      <p>{intro}</p>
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
      {problem}
      {submit('Find me')}
    </form>
  )
}
