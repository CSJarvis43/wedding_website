import { useInfiniteQuery } from '@tanstack/react-query'
import { Lock } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { Input } from '@/components/ui/input'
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

import { useFocusRequest } from './useFocusRequest'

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
    <li
      // Takes focus when it's the first of the last page, since "Show older" goes away.
      tabIndex={-1}
      data-focus={`history-entry-${entry.id}`}
      className="px-4 py-3 text-[15px] break-words text-ink"
    >
      <p>
        <span className="font-medium">
          {TABLE_LABELS[entry.table] ?? entry.table} ·{' '}
          {ACTION_LABELS[entry.action] ?? entry.action}
        </span>
        {entry.subject && <span> · {entry.subject}</span>}
      </p>
      <p className="text-ink-muted">
        {ACTOR_LABELS[entry.actor] ?? entry.actor} ·{' '}
        <time dateTime={entry.occurred_at}>
          {formatTime(entry.occurred_at)}
        </time>
      </p>
      {entry.changes.length > 0 && (
        <div className="mt-1">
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
const NO_FILTERS = { table: ALL, action: ALL, actor: ALL, from: '', to: '' }
type Filters = typeof NO_FILTERS

// Stands for a date field with only some of its parts filled in.
const PARTIAL = 'partial'
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

// Local midnight of a date input's day, or of a day `later`. Built from the parts, since
// `new Date('2027-01-01')` would be midnight UTC. Null for a date that isn't finished: a
// year passes through 0002, 0020 and 0202 as it's typed.
function localMidnight(day: string, later = 0): string | null {
  const [, year, month, date] = DAY.exec(day) ?? []
  if (!year || Number(year) < 1000 || Number(year) > 9998) return null
  return new Date(
    Number(year),
    Number(month) - 1,
    Number(date) + later,
  ).toISOString()
}

// The query string of the history request, without the "?", or why there's none to make.
// The values are fixed words and times, never anything typed about a person.
function searchFor(
  filters: Filters,
): { search: string } | { problem: 'unfinished' | 'order' } {
  const { from, to, ...words } = filters
  const query = new URLSearchParams(
    Object.entries(words).filter(([, value]) => value !== ALL),
  )
  // "To" is a whole day too, so the request ends at the midnight after it.
  const since = from ? localMidnight(from) : undefined
  const until = to ? localMidnight(to, 1) : undefined
  if (since === null || until === null) return { problem: 'unfinished' }
  if (from && to && from > to) return { problem: 'order' }
  if (since) query.set('since', since)
  if (until) query.set('until', until)
  return { search: query.toString() }
}

function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

const ORDER_ERROR = '“From” is after “To”.'

// Uncontrolled: writing a value back would wipe a date that's only partly filled in. The
// panel empties it by remounting it.
function DateFilter({
  id,
  label,
  invalid,
  onRead,
}: {
  id: string
  label: string
  invalid: boolean
  // The field's day, '' when it's empty, or `PARTIAL`.
  onRead: (value: string) => void
}) {
  // With only some parts filled in the value is '', the same as empty, and React reports no
  // change between the two. So the field is also read on events that fire regardless.
  const read = ({ currentTarget }: { currentTarget: HTMLInputElement }) =>
    onRead(currentTarget.validity.badInput ? PARTIAL : currentTarget.value)

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="date"
        className="h-11"
        onChange={read}
        onInput={read}
        onKeyUp={read}
        onBlur={read}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? 'history-date-error' : undefined}
      />
    </div>
  )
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

function failureMessage(
  error: unknown,
  older: boolean,
  hasRows: boolean,
): string {
  if (error instanceof ApiError && error.status === 404) {
    return "This household is no longer on the list, so its history isn't available."
  }
  if (older) return "Couldn't load older changes. Try again."
  const doing = hasRows ? 'update' : 'load'
  return `Couldn't ${doing} the history. Reload the page to try again.`
}

// What changed on one household, newest first (GET .../history). Render it with a `key` per
// household, so that filters can't carry over to another one.
export function HistoryPanel({ id }: { id: string }) {
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  // Counts "Clear filters", to start the date inputs over: a half-typed date has no value,
  // so emptying it wouldn't.
  const [cleared, setCleared] = useState(0)
  const asked = searchFor(filters)
  const search = 'search' in asked ? asked.search : null
  const problem = 'problem' in asked ? asked.problem : null
  const filtered = search !== ''
  const history = useInfiniteQuery({
    // Under the household's key, so whatever invalidates the household reads this again.
    // The filters are in the key too, so rows are only ever shown under the filters that
    // asked for them, and a late answer goes where nothing reads it.
    queryKey: ['admin', 'household', id, 'history', search],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams(search ?? '')
      // A cursor, not an offset: a save made meanwhile doesn't shift rows between pages.
      if (pageParam !== null) params.set('before', String(pageParam))
      // Not `params.size`, which Safari before 17 and Chrome before 113 don't have.
      const text = params.toString()
      const query = text && `?${text}`
      return apiGet<HistoryAnswer>(
        `/api/admin/households/${id}/history${query}`,
      )
    },
    // Only what's on screen is kept, so invalidating the household reads one history, not
    // one for every filter tried.
    gcTime: 0,
    // With unusable dates nothing is asked, and no rows are shown as if they matched.
    enabled: search !== null,
    initialPageParam: null as number | null,
    getNextPageParam: (page) => page.next_before,
  })
  useLoginRedirect(history.error)

  const set = (name: keyof Filters) => (value: string) =>
    // The date fields are read on every key, mostly to find nothing new.
    setFilters((current) =>
      current[name] === value ? current : { ...current, [name]: value },
    )

  const entries = history.data?.pages.flatMap((page) => page.entries) ?? []

  // When gift claims appear: null once they have, undefined until an answer says. Kept
  // apart from the rows, which a change of filter drops.
  const [hiddenUntil, setHiddenUntil] = useState<string | null>()
  const pages = history.data?.pages
  // A later page can be the first to say they've appeared.
  const answered = pages?.some((page) => page.claims_hidden_until === null)
    ? null
    : pages?.[0]?.claims_hidden_until
  // They're never hidden again, whatever an older answer says.
  if (answered !== undefined && hiddenUntil !== null) {
    if (answered !== hiddenUntil) setHiddenUntil(answered)
  }
  const { registry_claim: claimLabel, ...otherTables } = TABLE_LABELS
  const tables = {
    [ALL]: 'Everything',
    ...otherTables,
    ...(hiddenUntil === null && { registry_claim: claimLabel! }),
  }
  // Hidden while another try is under way, so a second failure is announced again. A 401
  // leaves for the login page.
  const failed =
    history.isError &&
    !history.isFetching &&
    !(history.error instanceof ApiError && history.error.status === 401)
  const failure = failed && (
    <ErrorNote role="alert" className="mt-3">
      {failureMessage(
        history.error,
        history.isFetchNextPageError,
        entries.length > 0,
      )}
    </ErrorNote>
  )
  // Also while offline, when the request waits for the browser.
  const busy = history.fetchStatus !== 'idle'
  const focus = useFocusRequest(history.isFetching)

  async function showOlder() {
    const shown = history.data?.pages.length ?? 0
    // Not cancelling: a second click joins the request already out, and a refresh under
    // way is left to finish.
    const result = await history.fetchNextPage({ cancelRefetch: false })
    const added = result.data?.pages[shown]
    // With no more to load the button goes, so focus goes to the first of the new rows.
    if (added && !result.hasNextPage) {
      focus(`history-entry-${added.entries[0]?.id}`, 'history-heading')
    }
  }

  return (
    <section aria-labelledby="history-heading" className="mt-10 min-w-0">
      <h2
        id="history-heading"
        data-focus="history-heading"
        tabIndex={-1}
        className="text-2xl"
      >
        History
      </h2>
      <div className="mt-3 grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 md:grid-cols-3">
        <Filter
          id="history-table"
          label="What"
          value={filters.table}
          items={tables}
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
        <DateFilter
          key={`from-${cleared}`}
          id="history-from"
          label="From"
          invalid={problem === 'order'}
          onRead={set('from')}
        />
        <DateFilter
          key={`to-${cleared}`}
          id="history-to"
          label="To"
          invalid={problem === 'order'}
          onRead={set('to')}
        />
      </div>
      {problem === 'order' && (
        <ErrorNote id="history-date-error" role="alert" className="mt-3">
          {ORDER_ERROR}
        </ErrorNote>
      )}
      <TextButton
        className="mt-1"
        onClick={() => {
          setFilters(NO_FILTERS)
          setCleared((count) => count + 1)
        }}
      >
        Clear filters
      </TextButton>
      {/* Not a `Note`: there's at most one per page, and the address form has one. */}
      {hiddenUntil && (
        <p className="mt-2 flex items-start gap-2 text-ink-muted">
          <Lock aria-hidden="true" className="mt-1 size-4 shrink-0" />
          <span>Gift claims are hidden until {formatDay(hiddenUntil)}.</span>
        </p>
      )}
      {/* Always rendered, so the text is announced when it appears. */}
      <div role="status" className="mt-3 text-ink-muted empty:mt-0">
        {problem === 'unfinished' && <p>Finish the date to see changes.</p>}
        {history.isPaused && (
          <p>
            You&apos;re offline. The history will load when you&apos;re back
            online.
          </p>
        )}
        {!problem && history.isPending && !history.isPaused && !failed && (
          <p>Loading…</p>
        )}
        {history.data && entries.length === 0 && (
          <p>
            {filtered
              ? 'No changes match these filters.'
              : 'No changes recorded yet.'}
          </p>
        )}
      </div>
      {!history.isFetchNextPageError && failure}
      {entries.length > 0 && (
        <ol className="mt-3 divide-y divide-line border-y border-line bg-surface">
          {entries.map((entry) => (
            <Entry key={entry.id} entry={entry} />
          ))}
        </ol>
      )}
      {history.isFetchNextPageError && failure}
      {history.hasNextPage && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          disabled={busy}
          focusableWhenDisabled
          onClick={() => void showOlder()}
        >
          {history.isFetching ? 'Loading…' : 'Show older'}
        </Button>
      )}
    </section>
  )
}
