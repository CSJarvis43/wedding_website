import { useQuery, type QueryClient } from '@tanstack/react-query'

import { ApiError } from './api'
import {
  fetchMyClaims,
  HOUSEHOLD_CLAIMS_KEY,
  REGISTRY_ITEMS_KEY,
} from './registry'

// Forgets everything about the household, for when the sign-in ends or changes. Cancel and
// reset, not remove, so an in-flight or mounted household query can't keep the old one.
export async function resetHousehold(queryClient: QueryClient): Promise<void> {
  await queryClient.cancelQueries({ queryKey: ['household'] })
  await queryClient.resetQueries({ queryKey: ['household'] })
}

export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401
}

// The server refused a write because the cookie now names another household than the page
// shows: a second household's link was opened in this browser.
export function isOtherHousehold(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 409 &&
    error.detail === "You're now signed in as another household"
  )
}

// The household's own claims. Pass `enabled` once /me has said who that is.
export function useMyClaims(enabled: boolean) {
  return useQuery({
    queryKey: HOUSEHOLD_CLAIMS_KEY,
    queryFn: fetchMyClaims,
    // Not asked again after a 401 until the household is reset, so /me answering once more
    // doesn't fetch claims that were just refused.
    enabled: (query) => enabled && !isUnauthorized(query.state.error),
  })
}

// After a claim or undo: the household's claims and the public counts have both moved.
export async function refreshClaims(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: HOUSEHOLD_CLAIMS_KEY }),
    queryClient.invalidateQueries({ queryKey: REGISTRY_ITEMS_KEY }),
  ])
}
