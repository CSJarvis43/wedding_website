import { useQuery } from '@tanstack/react-query'
import { cn } from 'cn'
import { Check, Clock } from 'lucide-react'
import { useId, useState } from 'react'
import { Link, useNavigate } from 'react-router'

import { SectionHeading } from '@/components/layout/SectionHeading'
import { Button, buttonVariants } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { TextLink } from '@/components/ui/text-link'
import { apiGet, apiPost } from '@/lib/api'
import { useLoginRedirect } from '@/lib/useLoginRedirect'

import { AdminLayout } from './AdminLayout'
import { HouseholdForm } from './HouseholdForm'
import { plural } from './importHelpers'

type HouseholdSummary = {
  id: number
  display_name: string
  guest_count: number // invited guests
  maybe_count: number
  has_address: boolean
}

const headerCell =
  'px-4 py-3 text-left text-xs font-medium tracking-caps text-sage-deep uppercase'

// Guests can't reach a household that only has maybes (D31).
const notInvitedYet = (h: HouseholdSummary) =>
  h.maybe_count > 0 && h.guest_count === 0

// Its address isn't one to chase until someone there is invited.
const isWaiting = (h: HouseholdSummary) => !h.has_address && !notInvitedYet(h)

// Totals for the whole list, whatever is filtered out of the table below.
function Totals({ households }: { households: HouseholdSummary[] }) {
  const guests = households.reduce((sum, h) => sum + h.guest_count, 0)
  const maybes = households.reduce((sum, h) => sum + h.maybe_count, 0)
  const hidden = households.filter(notInvitedYet).length
  const waiting = households.filter(isWaiting).length
  const totals: [number, string][] = [
    [households.length, households.length === 1 ? 'household' : 'households'],
    [guests, guests === 1 ? 'guest' : 'guests'],
    ...(maybes > 0 ? [[maybes, 'maybe'] as [number, string]] : []),
    ...(hidden > 0 ? [[hidden, 'not invited yet'] as [number, string]] : []),
    [waiting, 'waiting for an address'],
  ]

  return (
    <ul
      aria-label="Summary"
      className="flex flex-wrap gap-x-8 gap-y-2 border-y border-line py-3"
    >
      {totals.map(([count, label]) => (
        <li key={label}>
          <span className="font-medium text-ink">{count}</span>{' '}
          <span className="text-ink-muted">{label}</span>
        </li>
      ))}
    </ul>
  )
}

// "Waiting" is what the couple has to chase, so it stands out.
function Status({ household }: { household: HouseholdSummary }) {
  const onFile = household.has_address
  if (!onFile && notInvitedYet(household)) {
    return (
      <span className="whitespace-nowrap text-ink-muted">Not invited yet</span>
    )
  }
  const Icon = onFile ? Check : Clock
  return (
    <span
      className={`inline-flex items-center gap-2 align-middle whitespace-nowrap ${onFile ? 'text-ink-muted' : 'font-medium text-ink'}`}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      {onFile ? 'On file' : 'Waiting'}
    </span>
  )
}

type AddressFilter = 'all' | 'waiting' | 'on-file'

const FILTERS: { value: AddressFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'waiting', label: 'Waiting' },
  { value: 'on-file', label: 'On file' },
]

// The totals, the search and filter, and the table. The search stays in component state: a
// household's name doesn't belong in the URL, storage or logs.
function HouseholdList({ households }: { households: HouseholdSummary[] }) {
  const searchId = useId()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<AddressFilter>('all')
  const wanted = search.trim().toLowerCase()
  const rows = households.filter(
    (h) =>
      h.display_name.toLowerCase().includes(wanted) &&
      (filter === 'all' ||
        (filter === 'on-file' ? h.has_address : isWaiting(h))),
  )

  return (
    <div className="flex flex-col gap-6">
      <Totals households={households} />

      <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <div className="flex min-w-0 flex-1 basis-60 flex-col gap-2">
          <Label htmlFor={searchId}>Find a household</Label>
          <Input
            id={searchId}
            type="search"
            autoComplete="off"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-11"
          />
        </div>
        <RadioGroup
          legend="Address"
          value={filter}
          onValueChange={(value) => setFilter(value as AddressFilter)}
          className="w-auto"
        >
          {FILTERS.map(({ value, label }) => (
            <RadioGroupItem
              key={value}
              value={value}
              className="h-11 flex-none px-4 text-xs min-[480px]:px-4"
            >
              {label}
            </RadioGroupItem>
          ))}
        </RadioGroup>
      </div>

      {/* Always rendered, so the change is announced. The table row shows it to the eye. */}
      <p role="status" className="sr-only">
        {rows.length === 0 ? 'No households match.' : ''}
      </p>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse bg-surface text-[15px]">
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className={headerCell}>
                Household
              </th>
              <th
                scope="col"
                className={`${headerCell} hidden text-right min-[480px]:table-cell`}
              >
                Guests
              </th>
              <th scope="col" className={headerCell}>
                Address
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((household) => (
              <tr
                key={household.id}
                className="group/row border-b border-line hover:bg-lilac-wash"
              >
                <th
                  scope="row"
                  className="px-4 py-1.5 text-left font-normal text-ink"
                >
                  <TextLink
                    to={`/admin/households/${household.id}`}
                    className="wrap-anywhere"
                  >
                    {household.display_name}
                  </TextLink>
                  {/* Below 480px the Guests column is hidden, so the count sits here. */}
                  <span className="block pb-2 text-sm text-ink-muted min-[480px]:hidden">
                    {plural(household.guest_count, 'guest', 'guests')}
                    {household.maybe_count > 0 &&
                      `, ${household.maybe_count} maybe`}
                  </span>
                </th>
                <td className="hidden px-4 py-1.5 text-right text-ink min-[480px]:table-cell">
                  {household.guest_count}
                  {household.maybe_count > 0 && (
                    <span className="block text-sm whitespace-nowrap text-ink-muted">
                      {household.maybe_count} maybe
                    </span>
                  )}
                </td>
                <td className="px-4 py-1.5">
                  <Status household={household} />
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={3} className="px-4 py-6 text-ink-muted">
                  No households match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// Through `cn`, so the variant's border colour replaces the base `border-transparent`.
const importLink = cn(buttonVariants({ variant: 'secondary', size: 'sm' }))

export function HouseholdsPage() {
  const households = useQuery({
    queryKey: ['admin', 'households'],
    queryFn: () => apiGet<HouseholdSummary[]>('/api/admin/households'),
  })
  useLoginRedirect(households.error)
  const navigate = useNavigate()
  const [adding, setAdding] = useState(false)

  return (
    <AdminLayout nav>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeading
          level={1}
          className="[&_h1]:text-[34px] md:[&_h1]:text-5xl"
        >
          Households
        </SectionHeading>
        <ul className="flex flex-wrap gap-3">
          <li>
            <Button size="sm" onClick={() => setAdding(true)}>
              Add household
            </Button>
          </li>
          <li>
            <Link to="/admin/import" className={importLink}>
              Import guest list
            </Link>
          </li>
          <li>
            <Link to="/admin/import/postable" className={importLink}>
              Import Postable addresses
            </Link>
          </li>
          <li>
            <Link to="/admin/removed" className={importLink}>
              Removed
            </Link>
          </li>
        </ul>
      </div>

      {adding && (
        <HouseholdForm
          title="Add household"
          save={(input) => apiPost('/api/admin/households', input)}
          onDone={(result) =>
            void navigate(`/admin/households/${(result as { id: number }).id}`)
          }
          onClose={() => setAdding(false)}
        />
      )}

      <div className="mt-8">
        {households.isPending && <p className="text-ink-muted">Loading…</p>}
        {households.isError && (
          <ErrorNote role="alert">
            Couldn&apos;t load the households. Try again.
          </ErrorNote>
        )}
        {households.data?.length === 0 && (
          <p className="text-ink-muted">No households yet.</p>
        )}
        {households.data && households.data.length > 0 && (
          <HouseholdList households={households.data} />
        )}
      </div>
    </AdminLayout>
  )
}
