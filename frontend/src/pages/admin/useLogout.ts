import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'

import { apiPost } from '@/lib/api'

export function useLogout() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: () => apiPost('/api/admin/logout'),
    onSuccess: () => {
      // Drop every cached admin answer so nothing shows to the next person at this screen.
      queryClient.removeQueries({ queryKey: ['admin'] })
      navigate('/admin/login')
    },
  })
}
