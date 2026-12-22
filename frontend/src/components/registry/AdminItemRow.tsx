// Parts of a gift's row on the admin registry.

import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { TextButton } from '@/components/ui/text-link'
import { type AdminItem, type Claimer, formatDate } from '@/lib/registry'

import { QuantityPicker } from './QuantityPicker'

// "Mark covered", asked in the gift's row. `left` is how many can still be marked, which
// the list may lower while the step is open.
export function MarkStep({
  item,
  left,
  pending,
  refused,
  onMark,
  onCancel,
  onControlGone,
}: {
  item: AdminItem
  left: number
  pending: boolean
  // The last try asked for more than was left.
  refused: boolean
  onMark: (quantity: number) => void
  onCancel: () => void
  // A control was taken away, perhaps from under the focus.
  onControlGone: () => void
}) {
  const [picked, setPicked] = useState(1)
  const quantity = Math.min(picked, left)
  const asking = left > 1 ? 'how-many' : left === 1 ? 'one' : 'none'
  const before = useRef({ asking, pending })
  useEffect(() => {
    const was = before.current
    before.current = { asking, pending }
    // Not when a mark of ours has just ended: the page says where the focus goes then.
    if (!was.pending && was.asking !== asking && asking !== 'how-many') {
      onControlGone()
    }
  }, [asking, pending, onControlGone])

  return (
    <div
      role="group"
      aria-label={`Mark covered: ${item.name}`}
      className="flex flex-col gap-3"
    >
      {asking === 'how-many' ? (
        <QuantityPicker
          value={quantity}
          max={left}
          busy={pending}
          onChange={setPicked}
        />
      ) : asking === 'one' ? (
        <p className="wrap-anywhere text-ink">Mark {item.name} as covered?</p>
      ) : (
        <p role={refused ? 'alert' : undefined} className="text-ink">
          This gift is already covered.
        </p>
      )}
      {refused && left > 0 && (
        <ErrorNote role="alert">Only {left} left</ErrorNote>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {left > 0 && (
          <Button
            key="confirm"
            size="sm"
            data-focus={`confirm-mark-${item.id}`}
            disabled={pending}
            onClick={() => onMark(quantity)}
          >
            Mark covered
          </Button>
        )}
        <TextButton
          key="cancel"
          // The row's buttons are gone, so put the focus on the safe choice.
          autoFocus
          data-focus={`cancel-mark-${item.id}`}
          // The request can't be recalled, so don't offer to.
          disabled={pending}
          onClick={onCancel}
        >
          Cancel
        </TextButton>
      </div>
    </div>
  )
}

// Who claimed a gift. The server only sends this from the reveal date on.
export function Claimers({
  itemId,
  claimers,
}: {
  itemId: number
  claimers: Claimer[]
}) {
  const headingId = `from-${itemId}`
  return (
    <div className="mt-3 border-t border-line pt-3">
      <p
        id={headingId}
        className="text-xs font-medium tracking-caps text-sage-deep uppercase"
      >
        From
      </p>
      <ul aria-labelledby={headingId} className="mt-1 space-y-2">
        {claimers.map((claimer) => (
          <li key={claimer.claim_id}>
            <span className="block wrap-anywhere text-ink">
              {claimer.display_name}
            </span>
            <span className="block text-ink-muted">
              Quantity {claimer.quantity} · {formatDate(claimer.created_at)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
