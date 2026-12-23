import { useInfiniteQuery } from '@tanstack/react-query'
import { useState } from 'react'

import { ErrorNote } from '@/components/ui/error-note'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { TextButton } from '@/components/ui/text-link'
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

// The value of a filter that isn't narrowing anything. It isn't sent.
const ALL = 'all'
const NO_FILTERS = { table: ALL, action: ALL, actor: ALL }
type Filters = typeof NO_FILTERS

// The query string of the history request, without the "?". The values are fixed words and
// dates, never anything typed about a person.
function searchFor(filters: Filters): string {
  const chosen = Object.entries(filters).filter(([, value]) => value !== ALL)
  return new URLSearchParams(chosen).toString()
}

function Filter({
  id,
  label,
  value,
  items,
  onChange,
}: {
  id: string
  label: string
  value: string
  // Value to label. Passed to the root too, so the trigger shows the label.
  items: Record<string, string>
  onChange: (value: string) => void
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Select
        items={items}
        value={value}
        onValueChange={(chosen) => onChange(chosen ?? ALL)}
      >
        <SelectTrigger id={id} size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {Object.entries(items).map(([option, text]) => (
            <SelectItem key={option} value={option}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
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
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  const search = searchFor(filters)
  const filtered = search !== ''
  const history = useInfiniteQuery({
    // Under the household's key, so whatever invalidates the household reads this again.
    // The filters are in the key too, so rows are only ever shown under the filters that
    // asked for them, and a late answer goes where nothing reads it.
    queryKey: ['admin', 'household', id, 'history', search],
    queryFn: () => {
      const query = search && `?${search}`
      return apiGet<HistoryAnswer>(
        `/api/admin/households/${id}/history${query}`,
      )
    },
    // Only what's on screen is kept, so invalidating the household reads one history, not
    // one for every filter tried.
    gcTime: 0,
    initialPageParam: null as number | null,
    getNextPageParam: (page) => page.next_before,
  })
  useLoginRedirect(history.error)

  const set = (name: keyof Filters) => (value: string) =>
    setFilters((current) => ({ ...current, [name]: value }))

  const entries = history.data?.pages.flatMap((page) => page.entries) ?? []
  const failed =
    history.isError &&
    !(history.error instanceof ApiError && history.error.status === 401)

  return (
    <section aria-labelledby="history-heading" className="mt-10 min-w-0">
      <h2 id="history-heading" className="text-2xl">
        History
      </h2>
      <div className="mt-3 grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 md:grid-cols-3">
        <Filter
          id="history-table"
          label="What"
          value={filters.table}
          items={{ [ALL]: 'Everything', ...TABLE_LABELS }}
          onChange={set('table')}
        />
        <Filter
          id="history-action"
          label="Action"
          value={filters.action}
          items={{ [ALL]: 'Any action', ...ACTION_LABELS }}
          onChange={set('action')}
        />
        <Filter
          id="history-actor"
          label="Changed by"
          value={filters.actor}
          items={{ [ALL]: 'Anyone', ...ACTOR_LABELS }}
          onChange={set('actor')}
        />
      </div>
      <TextButton className="mt-1" onClick={() => setFilters(NO_FILTERS)}>
        Clear filters
      </TextButton>
      {/* Always rendered, so the text is announced when it appears. */}
      <div role="status" className="mt-3 text-ink-muted empty:mt-0">
        {history.isPending && !failed && <p>Loading…</p>}
        {history.data && entries.length === 0 && (
          <p>
            {filtered
              ? 'No changes match these filters.'
              : 'No changes recorded yet.'}
          </p>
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
