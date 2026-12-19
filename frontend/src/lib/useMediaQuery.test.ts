import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { stubMatchMedia } from '../test/stubMatchMedia'
import { useMediaQuery } from './useMediaQuery'

const DESKTOP = '(min-width: 64rem)'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useMediaQuery', () => {
  it('returns whether the query matches', () => {
    stubMatchMedia({ [DESKTOP]: true })

    const { result } = renderHook(() => useMediaQuery(DESKTOP))

    expect(result.current).toBe(true)
  })

  it('returns false when the query does not match', () => {
    stubMatchMedia({ [DESKTOP]: false })

    const { result } = renderHook(() => useMediaQuery(DESKTOP))

    expect(result.current).toBe(false)
  })

  it('updates when the match changes', () => {
    const media = stubMatchMedia({ [DESKTOP]: false })
    const { result } = renderHook(() => useMediaQuery(DESKTOP))

    act(() => media.set(DESKTOP, true))

    expect(result.current).toBe(true)
  })
})
