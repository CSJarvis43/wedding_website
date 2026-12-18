import { describe, expect, it } from 'vitest'

import { ApiError } from './api'
import { shouldRetry } from './queryClient'

describe('shouldRetry', () => {
  it('never retries a client error such as 401 or 404', () => {
    expect(shouldRetry(0, new ApiError(401, 'x'))).toBe(false)
    expect(shouldRetry(0, new ApiError(404, 'x'))).toBe(false)
  })

  it('retries server and network errors up to 3 times', () => {
    expect(shouldRetry(0, new ApiError(503, 'x'))).toBe(true)
    expect(shouldRetry(2, new TypeError('Failed to fetch'))).toBe(true)
    expect(shouldRetry(3, new ApiError(503, 'x'))).toBe(false)
  })
})
