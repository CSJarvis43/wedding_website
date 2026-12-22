import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Minus, Plus } from 'lucide-react'
import { useState } from 'react'

import { Button, buttonVariants } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { TextButton } from '@/components/ui/text-link'
import { refreshClaims } from '@/lib/household'
import { claimItem, isWebLink, type RegistryItem } from '@/lib/registry'
import { useHousehold } from '@/lib/useHousehold'

import { StepTitle } from './StepTitle'

const stepperClass =
  'border-field-border bg-surface text-ink hover:border-field-border hover:bg-lilac-wash hover:text-ink'

function QuantityPicker({
  value,
  max,
  onChange,
}: {
  value: number
  max: number
  onChange: (value: number) => void
}) {
  return (
    <div role="group" aria-label="How many?" className="flex flex-col gap-2">
      <span className="text-xs font-medium tracking-caps text-sage-deep uppercase">
        How many?
      </span>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          size="icon"
          aria-label="One fewer"
          className={stepperClass}
          disabled={value <= 1}
          focusableWhenDisabled
          onClick={() => onChange(value - 1)}
        >
          <Minus aria-hidden="true" />
        </Button>
        <span aria-live="polite" className="min-w-8 text-center font-medium">
          {value}
        </span>
        <Button
          variant="secondary"
          size="icon"
          aria-label="One more"
          className={stepperClass}
          disabled={value >= max}
          focusableWhenDisabled
          onClick={() => onChange(value + 1)}
        >
          <Plus aria-hidden="true" />
        </Button>
        <span className="text-ink-muted">{max} still needed</span>
      </div>
    </div>
  )
}

// The content of the claim dialog, one step at a time. `item` is as it was when it opened.
export function ClaimDialog({
  item,
  onClose,
}: {
  item: RegistryItem
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const me = useHousehold()
  const left = item.desired - item.claimed
  const [quantity, setQuantity] = useState(1)
  const claim = useMutation({
    mutationKey: ['claim', item.id],
    mutationFn: (count: number) => claimItem(item.id, count),
    // Awaited, so the page is up to date before the thank-you appears.
    onSuccess: () => refreshClaims(queryClient),
  })

  const back = <TextButton onClick={onClose}>Back to the registry</TextButton>

  if (claim.isSuccess) {
    return (
      <>
        <StepTitle key="done">Thank you!</StepTitle>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {isWebLink(item.store_url) ? (
            <a
              href={item.store_url}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants()}
            >
              Go to store
            </a>
          ) : null}
          {back}
        </div>
      </>
    )
  }

  if (me.isError) {
    return (
      <>
        <StepTitle key="failed">{item.name}</StepTitle>
        <ErrorNote role="alert">Something went wrong. Try again.</ErrorNote>
        <Button variant="secondary" onClick={() => void me.refetch()}>
          Try again
        </Button>
      </>
    )
  }

  if (!me.data) {
    return (
      <>
        <StepTitle key="loading">{item.name}</StepTitle>
        <p className="text-ink-muted">Loading…</p>
      </>
    )
  }

  return (
    <>
      <StepTitle key="confirm">{item.name}</StepTitle>
      <p className="text-ink-muted">Claiming as {me.data.display_name}</p>
      {left > 1 ? (
        <QuantityPicker value={quantity} max={left} onChange={setQuantity} />
      ) : null}
      <p>
        The couple will see it&apos;s covered, but not who it&apos;s from, until
        the wedding day.
      </p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button onClick={() => claim.mutate(quantity)}>
          Yes, I&apos;ll get this
        </Button>
        <TextButton onClick={onClose}>Cancel</TextButton>
      </div>
    </>
  )
}
