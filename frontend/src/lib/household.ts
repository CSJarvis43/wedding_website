import type { QueryClient } from '@tanstack/react-query'

// Forgets everything about the household, for when the sign-in ends or changes. Cancel and
// reset, not remove, so an in-flight or mounted household query can't keep the old one.
export async function resetHousehold(queryClient: QueryClient): Promise<void> {
  await queryClient.cancelQueries({ queryKey: ['household'] })
  await queryClient.resetQueries({ queryKey: ['household'] })
}
