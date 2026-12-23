import { QueryClient } from '@tanstack/react-query'

import { ApiError } from './api'

const MAX_RETRIES = 3

// Retrying a client error (401, 404...) can't change the answer and only delays it: a
// logged-out admin would wait several seconds for the redirect to login. Server and network
// errors may be passing, so those are retried.
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
    return false
  }
  return failureCount < MAX_RETRIES
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: shouldRetry },
      // Offline, a save fails at once and says so. The default queues it: the form waits with
      // no word, and the write is sent later, or lost on a reload.
      mutations: { networkMode: 'always' },
    },
  })
}
