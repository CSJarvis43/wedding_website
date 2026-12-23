// Parts of a gift's row on the admin registry.

import { Gift } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { TextButton } from '@/components/ui/text-link'
import { type AdminItem, type Claimer, formatDate } from '@/lib/registry'

import { QuantityPicker } from './QuantityPicker'

// The gift's whole picture, small. Give it a key of the url, so a new link is tried afresh.
export function ItemPicture({ url }: { url: string | null }) {
  const [failed, setFailed] = useState(false)
  return (
    <div className="size-16 shrink-0 border border-line">
      {url !== null && !failed ? (
        // Decorative: the name is right beside it.
        <img
          src={url}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
          className="size-full object-contain"
        />
      ) : (
        <div
          role="img"
          aria-label="No picture"
          className="flex size-full flex-col items-center justify-center bg-sage-wash text-center text-[10px] leading-tight font-medium text-ink-muted uppercase"
        >
          <Gift aria-hidden="true" className="mb-0.5 size-4" />
          No picture
        </div>
      )}
    </div>
  )
}

// What an admin has marked covered: one line per mark, each of which can be taken back.
export function MarkLines({
  item,
  disabled,
  onRemove,
}: {
  item: AdminItem
  disabled: boolean
  onRemove: (markId: number) => void
}) {
  const total = item.admin_marks.length
  return (
    <ul aria-label={`Marks on ${item.name}`} className="mt-2">
      {item.admin_marks.map(({ id, quantity }, index) => {
        // Numbered when there are several, so that no two read alike.
        const [which, of] =
          total > 1
            ? [` ${index + 1} of ${total}`, ` (mark ${index + 1} of ${total})`]
            : ['', '']
        return (
          <li key={id} className="flex flex-wrap items-center gap-x-4">
            <span className="text-ink">
              {quantity} marked by you{of}
            </span>
            <TextButton
              aria-label={`Remove mark${which}: ${quantity} on ${item.name}`}
              data-focus={`unmark-${id}`}
              disabled={disabled}
              onClick={() => onRemove(id)}
            >
              Remove mark
            </TextButton>
          </li>
        )
      })}
    </ul>
  )
}

// "Mark covered", asked in the gift's row. `left` is how many can still be marked, which
// the list may lower while the step is open.
export function MarkStep({
  item,
  left,
  pending,
  disabled,
  refused,
  onMark,
  onCancel,
  onControlGone,
}: {
  item: AdminItem
  left: number
  pending: boolean
  // Some mark is being saved or removed.
  disabled: boolean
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
        <p key="one" className="wrap-anywhere text-ink">
          Mark {item.name} as covered?
        </p>
      ) : (
        // Its own key: an alert role added to a paragraph already there can go unheard.
        <p key="none" role={refused ? 'alert' : undefined} className="text-ink">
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
            disabled={disabled}
            pending={pending}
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
