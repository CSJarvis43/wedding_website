import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Navigate } from 'react-router'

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
  if (me.isError) {
    return (
      <p role="alert" className="p-6 text-ink">
        Couldn&apos;t reach the server. Try again.
      </p>
    )
  }
  return children
}
