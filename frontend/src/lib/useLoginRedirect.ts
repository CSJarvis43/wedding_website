import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useNavigate } from 'react-router'

import { ApiError } from './api'

// When an admin request comes back 401 (the session expired, or the admin logged out in
// another tab), drop every cached admin answer and go to the login page.
export function useLoginRedirect(error: unknown) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const unauthorized = error instanceof ApiError && error.status === 401

  useEffect(() => {
    if (!unauthorized) return
    queryClient.removeQueries({ queryKey: ['admin'] })
    navigate('/admin/login', { replace: true })
  }, [unauthorized, queryClient, navigate])
}
