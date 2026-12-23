import { useInfiniteQuery } from '@tanstack/react-query'

import { ErrorNote } from '@/components/ui/error-note'
import { ApiError, apiGet } from '@/lib/api'
import {
  ACTION_LABELS,
  ACTOR_LABELS,
  describeChange,
  formatTime,
  type HistoryAnswer,
  type HistoryChange,
  type HistoryEntry,
  TABLE_LABELS,
} from '@/lib/auditFormat'
import { useLoginRedirect } from '@/lib/useLoginRedirect'

function Change({
  change,
  entry,
}: {
  change: HistoryChange
  entry: HistoryEntry
}) {
  const described = describeChange(change, entry.action, entry.table)
  if ('note' in described) return <p>{described.note}</p>
  const { label, before, after } = described
  return (
    <p>
      {label}:{' '}
      {before !== undefined && (
        <>
          <span className="text-ink-muted">{before}</span>{' '}
          <span aria-hidden="true">→</span>{' '}
          <span className="sr-only">changed to</span>{' '}
        </>
      )}
      <span>{after}</span>
    </p>
  )
}

function Entry({ entry }: { entry: HistoryEntry }) {
  return (
    <li className="px-4 py-3 break-words text-ink">
      <p>
        <span className="font-medium">
          {TABLE_LABELS[entry.table] ?? entry.table} ·{' '}
          {ACTION_LABELS[entry.action] ?? entry.action}
        </span>
        {entry.subject && <span> · {entry.subject}</span>}
      </p>
      <p className="text-[15px] text-ink-muted">
        {ACTOR_LABELS[entry.actor] ?? entry.actor} ·{' '}
        <time dateTime={entry.occurred_at}>
          {formatTime(entry.occurred_at)}
        </time>
      </p>
      {entry.changes.length > 0 && (
        <div className="mt-1 text-[15px]">
          {entry.changes.map((change) => (
            <Change key={change.field} change={change} entry={entry} />
          ))}
        </div>
      )}
    </li>
  )
}

function failureMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 404) {
    return "This household is no longer on the list, so its history isn't available."
  }
  return "Couldn't load the history. Reload the page to try again."
}

// What changed on one household, newest first (GET .../history). Render it with a `key` per
// household, so that filters can't carry over to another one.
export function HistoryPanel({ id }: { id: string }) {
  const history = useInfiniteQuery({
    // Under the household's key, so whatever invalidates the household reads this again.
    queryKey: ['admin', 'household', id, 'history'],
    queryFn: () => apiGet<HistoryAnswer>(`/api/admin/households/${id}/history`),
    initialPageParam: null as number | null,
    getNextPageParam: (page) => page.next_before,
  })
  useLoginRedirect(history.error)

  const entries = history.data?.pages.flatMap((page) => page.entries) ?? []
  const failed =
    history.isError &&
    !(history.error instanceof ApiError && history.error.status === 401)

  return (
    <section aria-labelledby="history-heading" className="mt-10 min-w-0">
      <h2 id="history-heading" className="text-2xl">
        History
      </h2>
      {/* Always rendered, so the text is announced when it appears. */}
      <div role="status" className="mt-3 text-ink-muted empty:mt-0">
        {history.isPending && !failed && <p>Loading…</p>}
        {history.data && entries.length === 0 && (
          <p>No changes recorded yet.</p>
        )}
      </div>
      {failed && (
        <ErrorNote role="alert" className="mt-3">
          {failureMessage(history.error)}
        </ErrorNote>
      )}
      {entries.length > 0 && (
        <ol className="mt-3 divide-y divide-line border-y border-line bg-surface">
          {entries.map((entry) => (
            <Entry key={entry.id} entry={entry} />
          ))}
        </ol>
      )}
    </section>
  )
}
