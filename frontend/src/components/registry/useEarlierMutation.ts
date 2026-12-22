import {
  useMutationState,
  useQueryClient,
  type Mutation,
  type MutationKey,
} from '@tanstack/react-query'
import { useState } from 'react'

// The state of a request that was already on its way when this dialog mounted: one sent from an
// earlier opening, closed before the answer. Undefined when there was none.
export function useEarlierMutation(mutationKey: MutationKey) {
  const queryClient = useQueryClient()
  const [earlier] = useState<Mutation | undefined>(() =>
    queryClient
      .getMutationCache()
      .findAll({ mutationKey, status: 'pending' })
      .at(-1),
  )
  const [state] = useMutationState({
    filters: { predicate: (mutation) => mutation === earlier },
  })
  return state
}
