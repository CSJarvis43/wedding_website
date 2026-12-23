import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Navigate } from 'react-router'

import { ErrorNote } from '@/components/ui/error-note'
import { ApiError, apiGet } from '@/lib/api'

type Me = { email: string }

const meQueryKey = ['admin', 'me'] as const

// Shows its children only to a logged-in admin. Anyone else is sent to the login page.
export function RequireAdmin({ children }: { children: ReactNode }) {
  const me = useQuery({
    queryKey: meQueryKey,
    queryFn: () => apiGet<Me>('/api/admin/me'),
  })

  if (me.isPending) return null
  if (me.error instanceof ApiError && me.error.status === 401) {
    return <Navigate to="/admin/login" replace />
  }
  // Only with no earlier answer. A later check that fails for another reason (a brief outage)
  // would replace the page and lose an import review or a half-typed form.
  if (me.isError && !me.data) {
    return (
      <ErrorNote role="alert" className="m-6">
        Couldn&apos;t reach the server. Try again.
      </ErrorNote>
    )
  }
  return children
}
