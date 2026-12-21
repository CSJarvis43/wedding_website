import { useQuery } from '@tanstack/react-query'

import { apiGet } from './api'

export type HouseholdMe = { display_name: string; has_address: boolean }

// Every household query's key starts with 'household', so signing out can clear them all at once.
export const HOUSEHOLD_ME_KEY = ['household', 'me'] as const

// The household this browser's link cookie belongs to. A 401 means nobody is signed in.
// Not Infinity: a sign-out or link change in another tab corrects itself on the next window focus once the 5-minute stale time has passed.
export function useHousehold() {
  return useQuery({
    queryKey: HOUSEHOLD_ME_KEY,
    queryFn: () => apiGet<HouseholdMe>('/api/household/me'),
    staleTime: 5 * 60_000,
  })
}
