import { vi } from 'vitest'

// Handlers get the request's init, to tell a GET from a PATCH on one URL.
type Handler = (init?: RequestInit) => Response | Promise<Response>

// Replaces fetch with one that answers by URL. An unexpected URL fails loudly, so a test
// never silently depends on a request it didn't set up. Undo with vi.unstubAllGlobals().
export function stubFetch(handlers: Record<string, Handler>) {
  const fetchMock = vi.fn<
    (url: string, init?: RequestInit) => Promise<Response>
  >((url, init) => {
    const handler = handlers[url]
    if (!handler) throw new Error(`Unexpected fetch: ${url}`)
    return Promise.resolve(handler(init))
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
