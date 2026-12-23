import { useQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'

import { SectionHeading } from '@/components/layout/SectionHeading'
import { ErrorNote } from '@/components/ui/error-note'
import { TextButton } from '@/components/ui/text-link'
import { apiGet, apiPost } from '@/lib/api'
import { useLoginRedirect } from '@/lib/useLoginRedirect'

import { AdminLayout } from './AdminLayout'
import { BackLink } from './BackLink'
import { useHouseholdWrite, writeError } from './householdApi'
import { plural } from './importHelpers'

type Removed = {
  households: {
    id: number
    display_name: string
    guest_count: number
    removed_at: string
  }[]
  guests: {
    id: number
    household_id: number
    household_name: string
    first_name: string
    last_name: string
    removed_at: string
  }[]
}

type Row = { key: string; name: string; detail: string; url: string }

function removedOn(iso: string) {
  return `Removed ${new Date(iso).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })}`
}

function Rows({
  title,
  rows,
  busy,
  onRestore,
}: {
  title: string
  rows: Row[]
  busy: boolean
  onRestore: (row: Row) => void
}) {
  if (rows.length === 0) return null
  const id = `removed-${title.toLowerCase()}`
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="text-2xl">
        {title}
      </h2>
      <ul className="mt-3 divide-y divide-line border-y border-line bg-surface">
        {rows.map((row) => (
          <li
            key={row.key}
            className="flex flex-wrap items-center justify-between gap-x-6 px-4 py-2"
          >
            <div className="min-w-0 wrap-anywhere">
              <div className="text-ink">{row.name}</div>
              <div className="text-ink-muted">{row.detail}</div>
            </div>
            <TextButton
              aria-label={`Restore ${row.name}`}
              aria-disabled={busy}
              onClick={() => {
                if (!busy) onRestore(row)
              }}
            >
              Restore
            </TextButton>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function RemovedPage() {
  const removed = useQuery({
    queryKey: ['admin', 'removed'],
    queryFn: () => apiGet<Removed>('/api/admin/households/removed'),
  })
  useLoginRedirect(removed.error)
  const [restored, setRestored] = useState('')
  const status = useRef<HTMLParagraphElement>(null)
  const restore = useHouseholdWrite(
    (row: Row) => apiPost(row.url),
    () => {},
  )

  const onRestore = (row: Row) => {
    setRestored('')
    restore.mutate(row, {
      onSuccess: () => {
        setRestored(`Restored ${row.name}.`)
        // The row's button is gone, so focus goes to what happened.
        status.current?.focus()
      },
    })
  }

  const households: Row[] = (removed.data?.households ?? []).map((h) => ({
    key: `household-${h.id}`,
    name: h.display_name,
    detail: `${plural(h.guest_count, 'guest', 'guests')} · ${removedOn(h.removed_at)}`,
    url: `/api/admin/households/${h.id}/restore`,
  }))
  const guests: Row[] = (removed.data?.guests ?? []).map((g) => ({
    key: `guest-${g.id}`,
    name: `${g.first_name} ${g.last_name}`,
    detail: `${g.household_name} · ${removedOn(g.removed_at)}`,
    url: `/api/admin/households/${g.household_id}/guests/${g.id}/restore`,
  }))
  const failed = writeError(restore.error, 'restore')

  return (
    <AdminLayout nav>
      <BackLink />
      <SectionHeading
        level={1}
        className="mt-2 [&_h1]:text-[34px] md:[&_h1]:text-5xl"
      >
        Removed
      </SectionHeading>

      <div className="mt-8 flex flex-col gap-8">
        {/* Always rendered, so the change is announced. */}
        <p ref={status} role="status" tabIndex={-1} className="text-ink">
          {restored}
        </p>
        {failed && <ErrorNote role="alert">{failed}</ErrorNote>}
        {removed.isPending && <p className="text-ink-muted">Loading…</p>}
        {removed.isError && (
          <ErrorNote role="alert">
            Couldn&apos;t load the removed list. Try again.
          </ErrorNote>
        )}
        {removed.data && households.length + guests.length === 0 && (
          <p className="text-ink-muted">Nothing has been removed.</p>
        )}
        <Rows
          title="Households"
          rows={households}
          busy={restore.isPending}
          onRestore={onRestore}
        />
        <Rows
          title="Guests"
          rows={guests}
          busy={restore.isPending}
          onRestore={onRestore}
        />
      </div>
    </AdminLayout>
  )
}
