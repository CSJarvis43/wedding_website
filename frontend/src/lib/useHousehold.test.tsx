import { QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { stubFetch } from '@/test/stubFetch'

import { createQueryClient } from './queryClient'
import { HOUSEHOLD_ME_KEY, useHousehold } from './useHousehold'

const ME = '/api/household/me'

function setup() {
  const queryClient = createQueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  return { queryClient, wrapper }
}

afterEach(() => vi.unstubAllGlobals())

describe('useHousehold', () => {
  it('returns the household from /me', async () => {
    stubFetch({
      [ME]: () =>
        Response.json({
          id: 1,
          display_name: 'The Doe Family',
          has_address: false,
        }),
    })
    const { wrapper } = setup()

    const { result } = renderHook(() => useHousehold(), { wrapper })

    await waitFor(() =>
      expect(result.current.data).toEqual({
        id: 1,
        display_name: 'The Doe Family',
        has_address: false,
      }),
    )
  })

  it('settles on a 401 without retrying', async () => {
    const fetchMock = stubFetch({
      [ME]: () => Response.json({ detail: 'Open your link' }, { status: 401 }),
    })
    const { wrapper } = setup()

    const { result } = renderHook(() => useHousehold(), { wrapper })

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.data).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('shares the [household, me] cache entry', () => {
    const fetchMock = stubFetch({})
    const { queryClient, wrapper } = setup()
    queryClient.setQueryData(HOUSEHOLD_ME_KEY, {
      id: 1,
      display_name: 'The Doe Family',
      has_address: true,
    })

    const { result } = renderHook(() => useHousehold(), { wrapper })

    expect(HOUSEHOLD_ME_KEY).toEqual(['household', 'me'])
    expect(result.current.data?.display_name).toBe('The Doe Family')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
