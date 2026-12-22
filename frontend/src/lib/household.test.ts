import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'

import { ApiError } from './api'
import { resetHousehold } from './household'
import { REGISTRY_ITEMS_KEY } from './registry'
import { HOUSEHOLD_ME_KEY } from './useHousehold'

describe('resetHousehold', () => {
  it('forgets a signed-out answer and keeps the public registry list', async () => {
    const queryClient = new QueryClient()
    await queryClient
      .fetchQuery({
        queryKey: HOUSEHOLD_ME_KEY,
        queryFn: () => Promise.reject(new ApiError(401, 'signed out')),
        retry: false,
      })
      .catch(() => {})
    queryClient.setQueryData(REGISTRY_ITEMS_KEY, ['a gift'])
    expect(queryClient.getQueryState(HOUSEHOLD_ME_KEY)?.errorUpdateCount).toBe(
      1,
    )

    await resetHousehold(queryClient)

    const me = queryClient.getQueryState(HOUSEHOLD_ME_KEY)
    expect(me?.error).toBeNull()
    expect(me?.errorUpdateCount).toBe(0)
    expect(queryClient.getQueryData(REGISTRY_ITEMS_KEY)).toEqual(['a gift'])
  })
})
