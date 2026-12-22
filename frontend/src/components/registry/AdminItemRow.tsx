// Parts of a gift's row on the admin registry.

import { type Claimer, formatDate } from '@/lib/registry'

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
