import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query'

import { ApiError, apiGet } from './api'

export type HouseholdMe = {
  // Sent back with each write, so the server can tell this page is out of date.
  id: number
  display_name: string
  has_address: boolean
}

// Every household query's key starts with 'household', so signing out can clear them all at once.
export const HOUSEHOLD_ME_KEY = ['household', 'me'] as const

// The clients whose last answer from /me was a 401. A query with no data goes back to pending,
// with no error, while it refetches, so it can't say how it last settled.
const refused = new WeakSet<QueryClient>()

const isRefusal = (error: unknown) =>
  error instanceof ApiError && error.status === 401

async function fetchMe({ client }: { client: QueryClient }) {
  try {
    const me = await apiGet<HouseholdMe>('/api/household/me')
    refused.delete(client)
    return me
  } catch (error) {
    if (isRefusal(error)) refused.add(client)
    else refused.delete(client)
    throw error
  }
}

// The household this browser's link cookie belongs to. A 401 means nobody is signed in.
// Not Infinity: a sign-out or link change in another tab corrects itself on the next window focus once the 5-minute stale time has passed.
export function useHousehold() {
  return useQuery({
    queryKey: HOUSEHOLD_ME_KEY,
    queryFn: fetchMe,
    staleTime: 5 * 60_000,
  })
}

// Whether nobody is signed in: the last /me answer was a 401, even if older data is still held
// or it's being asked again. Any other failure says nothing about who is there.
export function useSignedOut(me: ReturnType<typeof useHousehold>): boolean {
  const queryClient = useQueryClient()
  if (isRefusal(me.error)) return true
  // No errors counted means the household has been reset since that answer.
  return (
    !me.data &&
    me.errorUpdateCount > 0 &&
    !me.isError &&
    refused.has(queryClient)
  )
}
