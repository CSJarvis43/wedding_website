import { vi } from 'vitest'

type Handler = () => Response | Promise<Response>

// Replaces fetch with one that answers by URL. An unexpected URL fails loudly, so a test
// never silently depends on a request it didn't set up. Undo with vi.unstubAllGlobals().
export function stubFetch(handlers: Record<string, Handler>) {
  const fetchMock = vi.fn<
    (url: string, init?: RequestInit) => Promise<Response>
  >((url) => {
    const handler = handlers[url]
    if (!handler) throw new Error(`Unexpected fetch: ${url}`)
    return Promise.resolve(handler())
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
