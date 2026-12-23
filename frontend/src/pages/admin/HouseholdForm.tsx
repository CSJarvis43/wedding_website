import { ChevronDownIcon } from 'lucide-react'
import { useState } from 'react'

import { Label } from '@/components/ui/label'

import { FormDialog, TextField } from './FormDialog'
import { rejectedFields, useHouseholdWrite, writeError } from './householdApi'

const MAX_PLUS_ONES = 10
const NAME_ID = 'household-name'
const ALLOWANCE_ID = 'household-plus-ones'

export type HouseholdInput = {
  display_name: string
  plus_one_allowance: number
}

export function HouseholdForm({
  title,
  initial,
  save,
  onDone,
  onClose,
}: {
  title: string
  initial?: HouseholdInput
  // An edit is given only the fields the admin edited.
  save: (input: Partial<HouseholdInput>) => Promise<unknown>
  onDone: (result: unknown) => void
  onClose: () => void
}) {
  const [name, setName] = useState(initial?.display_name ?? '')
  const [allowance, setAllowance] = useState(initial?.plus_one_allowance ?? 0)
  const [edited, setEdited] = useState<ReadonlySet<keyof HouseholdInput>>(
    new Set(),
  )
  const touch = (field: keyof HouseholdInput) =>
    setEdited((set) => new Set(set).add(field))
  const [blank, setBlank] = useState(false)
  const write = useHouseholdWrite(save, onDone)

  const nameError = blank
    ? 'Enter a name.'
    : rejectedFields(write.error).includes('display_name')
      ? 'Check the household name.'
      : undefined

  const submit = () => {
    const empty = !name.trim()
    setBlank(empty)
    if (empty) {
      document.getElementById(NAME_ID)?.focus()
      return
    }
    const input = { display_name: name, plus_one_allowance: allowance }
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
      <TextField
        id={NAME_ID}
        label="Household name"
        value={name}
        held={write.isPending}
        onChange={(value) => {
          setName(value)
          touch('display_name')
        }}
        error={nameError}
      />
      <div className="flex flex-col gap-2">
        <Label htmlFor={ALLOWANCE_ID}>Plus-ones allowed</Label>
        {/* Native, styled like the state dropdown on the address page. */}
        <div className="relative">
          <select
            id={ALLOWANCE_ID}
            value={allowance}
            aria-disabled={write.isPending || undefined}
            onChange={(event) => {
              // A select has no readOnly: a held one ignores the choice.
              if (write.isPending) return
              setAllowance(Number(event.target.value))
              touch('plus_one_allowance')
            }}
            className="h-[52px] w-full appearance-none border border-field-border bg-surface pr-10 pl-4 text-base text-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          >
            {Array.from({ length: MAX_PLUS_ONES + 1 }, (_, n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          <ChevronDownIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-ink-muted"
          />
        </div>
      </div>
    </FormDialog>
  )
}
