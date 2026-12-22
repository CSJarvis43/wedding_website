import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'

import { RegistryPage } from '@/pages/RegistryPage'

// The registry page on its own, with a fresh query cache that doesn't retry.
export function renderRegistry() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RegistryPage />
    </QueryClientProvider>,
  )
  return queryClient
}
