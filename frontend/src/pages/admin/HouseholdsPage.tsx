import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleAlert } from 'lucide-react'
import { Link, useNavigate } from 'react-router'

import { SectionHeading } from '@/components/layout/SectionHeading'
import { Button } from '@/components/ui/button'
import { apiGet, apiPost } from '@/lib/api'
import { useLoginRedirect } from '@/lib/useLoginRedirect'

import { AdminLayout } from './AdminLayout'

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

export function HouseholdsPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const households = useQuery({
    queryKey: ['admin', 'households'],
    queryFn: () => apiGet<HouseholdSummary[]>('/api/admin/households'),
  })
  useLoginRedirect(households.error)
  const logout = useMutation({
    mutationFn: () => apiPost('/api/admin/logout'),
    onSuccess: () => {
      // Drop every cached admin answer so nothing shows to the next person at this screen.
      queryClient.removeQueries({ queryKey: ['admin'] })
      navigate('/admin/login')
    },
  })

  return (
    <AdminLayout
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
        <p
          role="alert"
          className="mt-6 flex items-center gap-2 border-l-2 border-fig pl-3 text-ink"
        >
          <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
          Couldn&apos;t log out. Try again.
        </p>
      )}

      <div className="mt-8">
        {households.isPending && <p className="text-ink-muted">Loading…</p>}
        {households.isError && (
          <p role="alert" className="border-l-2 border-fig pl-3 text-ink">
            Couldn&apos;t load the households. Try again.
          </p>
        )}
        {households.data?.length === 0 && (
          <p className="text-ink-muted">No households yet.</p>
        )}
        {households.data && households.data.length > 0 && (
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
                {households.data.map((household) => (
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
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AdminLayout>
  )
}
