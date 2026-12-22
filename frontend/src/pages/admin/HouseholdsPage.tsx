import { useQuery } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { Link } from 'react-router'

import { SectionHeading } from '@/components/layout/SectionHeading'
import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { apiGet } from '@/lib/api'
import { useLoginRedirect } from '@/lib/useLoginRedirect'

import { AdminLayout } from './AdminLayout'
import { useLogout } from './useLogout'

type HouseholdSummary = {
  id: number
  display_name: string
  guest_count: number
  has_address: boolean
}

const linkClass =
  'inline-flex min-h-11 items-center text-terracotta underline underline-offset-4 hover:text-terracotta-deep'

const headerCell =
  'px-4 py-3 text-left text-xs font-medium tracking-caps text-sage-deep uppercase'

// Totals for the whole list, whatever is filtered out of the table below.
function Totals({ households }: { households: HouseholdSummary[] }) {
  const guests = households.reduce((sum, h) => sum + h.guest_count, 0)
  const waiting = households.filter((h) => !h.has_address).length
  const totals = [
    [households.length, households.length === 1 ? 'household' : 'households'],
    [guests, guests === 1 ? 'guest' : 'guests'],
    [waiting, 'waiting for an address'],
  ] as const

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
      (filter === 'all' || h.has_address === (filter === 'on-file')),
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

      <div className="overflow-x-auto">
        <table className="w-full border-collapse bg-surface text-[15px]">
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className={headerCell}>
                Household
              </th>
              <th scope="col" className={`${headerCell} text-right`}>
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
                className="border-b border-line hover:bg-lilac-wash"
              >
                <th
                  scope="row"
                  className="px-4 py-3 text-left font-normal text-ink"
                >
                  <Link
                    to={`/admin/households/${household.id}`}
                    className="inline-flex min-h-11 items-center text-terracotta underline underline-offset-4 hover:text-terracotta-deep"
                  >
                    {household.display_name}
                  </Link>
                </th>
                <td className="px-4 py-3 text-right text-ink">
                  {household.guest_count}
                </td>
                <td
                  className={`px-4 py-3 ${household.has_address ? 'text-ink' : 'text-ink-muted'}`}
                >
                  {household.has_address ? 'Address on file' : 'Waiting'}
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

export function HouseholdsPage() {
  const households = useQuery({
    queryKey: ['admin', 'households'],
    queryFn: () => apiGet<HouseholdSummary[]>('/api/admin/households'),
  })
  useLoginRedirect(households.error)
  const logout = useLogout()

  return (
    <AdminLayout
      nav
      actions={
        <Button
          variant="secondary"
          size="sm"
          className="min-h-11"
          disabled={logout.isPending}
          onClick={() => logout.mutate()}
        >
          Log out
        </Button>
      }
    >
      <SectionHeading
        level={1}
        className="[&_h1]:text-[34px] md:[&_h1]:text-5xl"
      >
        Households
      </SectionHeading>

      <ul className="mt-6 flex flex-wrap gap-x-6">
        <li>
          <Link to="/admin/import" className={linkClass}>
            Import guest list
          </Link>
        </li>
        <li>
          <Link to="/admin/import/postable" className={linkClass}>
            Import Postable addresses
          </Link>
        </li>
      </ul>

      {logout.isError && (
        <ErrorNote role="alert" className="mt-6">
          Couldn&apos;t log out. Try again.
        </ErrorNote>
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
