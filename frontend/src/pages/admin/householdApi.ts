import { type Query, useMutation, useQueryClient } from '@tanstack/react-query'

import { ApiError } from '@/lib/api'
import { useLoginRedirect } from '@/lib/useLoginRedirect'

// A household's history, under its key: ['admin', 'household', id, 'history', search].
const isHistory = ({ queryKey }: Query) => queryKey[3] === 'history'

// An admin write to a household or guest. Everything that lists them is refetched before
// `onDone`, so the page behind the dialog is already right when it closes. The history is
// read again too, but not waited for: a failing read would hold the dialog for seconds.
export function useHouseholdWrite<T>(
  write: (input: T) => Promise<unknown>,
  onDone: (result: unknown) => void,
  // The queries to refetch. A removed household leaves out its own, which would now be a 404.
  stale: string[] = ['households', 'household', 'removed'],
) {
  const queryClient = useQueryClient()
  // Pages not on screen too, or going back to one would show the old answer for a moment.
  const refetch = () => {
    if (stale.includes('household')) {
      const history = { queryKey: ['admin', 'household'], predicate: isHistory }
      // Cancelled first: a read begun before the write would be joined, not restarted.
      void queryClient
        .cancelQueries(history)
        .then(() => queryClient.invalidateQueries(history))
    }
    return Promise.all(
      stale.map((key) =>
        queryClient.invalidateQueries({
          queryKey: ['admin', key],
          refetchType: 'all',
          predicate: (query) => !isHistory(query),
        }),
      ),
    )
  }
  const mutation = useMutation({
    mutationFn: write,
    onSuccess: async (result) => {
      await refetch()
      onDone(result)
    },
    // What's on screen may be out of date: someone else changed it first (404), or this write
    // saved and only its answer was lost. An untouched form sends nothing, so it must not be
    // showing old values.
    onError: (error) => {
      const refused = error instanceof ApiError && error.status < 500
      if (!refused || error.status === 404) void refetch()
    },
  })
  useLoginRedirect(mutation.error)
  return mutation
}

// The fields a 422 named.
export function rejectedFields(error: unknown): string[] {
  return error instanceof ApiError && error.status === 422
    ? error.fieldErrors.map((entry) => entry.field)
    : []
}

// What to say about a failed write as a whole. A 422 is shown under its fields instead.
export function writeError(error: unknown, verb = 'save'): string | null {
  if (!error || rejectedFields(error).length > 0) return null
  if (error instanceof ApiError && error.status === 409 && error.detail) {
    return error.detail
  }
  if (error instanceof ApiError && error.status === 404) {
    return verb === 'restore'
      ? "Couldn't restore. It may have been restored already."
      : 'This has already been removed. Reload the page.'
  }
  return `Couldn't ${verb}. Try again.`
}
