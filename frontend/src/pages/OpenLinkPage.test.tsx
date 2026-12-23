import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { GUEST_PAGES } from '@/lib/guestPages'
import { useHousehold } from '@/lib/useHousehold'
import { routes } from '@/router'
import { renderRoute } from '@/test/renderRoute'
import { stubFetch } from '@/test/stubFetch'
import { stubMatchMedia } from '@/test/stubMatchMedia'

const TOKEN = 'fake-token-000000000001'
// The pages a link may open in the app itself. Tests add their own and put these back.
const REAL_PAGES = [...GUEST_PAGES]
const SESSION = '/api/household/session'
const ME = '/api/household/me'

const opened = () => new Response(null, { status: 204 })
const notLoggedIn = () =>
  Response.json({ detail: 'Open your personal link' }, { status: 401 })

beforeEach(() => {
  stubMatchMedia()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  GUEST_PAGES.splice(0, GUEST_PAGES.length, ...REAL_PAGES)
})

describe('OpenLinkPage', () => {
  it('posts the token in the body and ends on /welcome, replacing the /h/ entry', async () => {
    const fetchMock = stubFetch({ [SESSION]: opened, [ME]: notLoggedIn })
    const router = renderRoute(`/h/${TOKEN}`)

    await waitFor(() => expect(router.state.location.pathname).toBe('/welcome'))
    expect(router.state.historyAction).toBe('REPLACE')
    expect(fetchMock).toHaveBeenCalledWith(
      SESSION,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ token: TOKEN }),
      }),
    )
    // The token is never in a URL.
    for (const [url] of fetchMock.mock.calls) expect(url).not.toContain(TOKEN)
  })

  it('goes to a listed page from /h/<token>/<page>', async () => {
    GUEST_PAGES.push('test-page')
    stubFetch({ [SESSION]: opened })
    const router = renderRoute(`/h/${TOKEN}/test-page`)

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/test-page'),
    )
  })

  it('opens the address form from /h/<token>/address', async () => {
    stubFetch({
      [SESSION]: opened,
      [ME]: () =>
        Response.json({
          id: 1,
          display_name: 'The Doe Family',
          has_address: false,
        }),
    })
    const router = renderRoute(`/h/${TOKEN}/address`)

    await waitFor(() => expect(router.state.location.pathname).toBe('/address'))
    expect(router.state.historyAction).toBe('REPLACE')
    expect(
      await screen.findByRole('heading', {
        name: 'Your address',
      }),
    ).toBeInTheDocument()
  })

  it('goes to /registry from /h/<token>/registry', async () => {
    stubFetch({
      [SESSION]: opened,
      [ME]: notLoggedIn,
      '/api/registry/items?offset=0&limit=10': () =>
        Response.json({ items: [], next_offset: null }),
    })
    const router = renderRoute(`/h/${TOKEN}/registry`)

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/registry'),
    )
  })

  it.each(['anything-else', '..%2Fadmin'])(
    'goes to /welcome for an unlisted page (%s)',
    async (page) => {
      GUEST_PAGES.push('test-page')
      stubFetch({ [SESSION]: opened, [ME]: notLoggedIn })
      const router = renderRoute(`/h/${TOKEN}/${page}`)

      await waitFor(() =>
        expect(router.state.location.pathname).toBe('/welcome'),
      )
    },
  )

  it('shows "Opening your invitation…" while it waits', () => {
    stubFetch({ [SESSION]: () => new Promise<Response>(() => {}) as never })
    renderRoute(`/h/${TOKEN}`)

    expect(screen.getByRole('status')).toHaveTextContent(
      'Opening your invitation…',
    )
  })

  it.each([404, 422])('says the link was not found on a %s', async (status) => {
    stubFetch({
      [SESSION]: () => Response.json({ detail: 'Link not found' }, { status }),
    })
    const router = renderRoute(`/h/${TOKEN}`)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "We couldn't find that link. If you copied it, check that it's complete, or contact us.",
    )
    expect(router.state.location.pathname).toBe(`/h/${TOKEN}`)
    // Retrying a link that doesn't exist can't help.
    expect(
      screen.queryByRole('button', { name: 'Try again' }),
    ).not.toBeInTheDocument()
  })

  it('asks the guest to wait on a 429', async () => {
    stubFetch({
      [SESSION]: () => Response.json({ detail: 'Too many' }, { status: 429 }),
    })
    renderRoute(`/h/${TOKEN}`)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many tries. Wait a few minutes and try again.',
    )
    // A button here would invite hammering the limit.
    expect(
      screen.queryByRole('button', { name: 'Try again' }),
    ).not.toBeInTheDocument()
  })

  it('offers Try again after a server error, and posts again', async () => {
    let calls = 0
    const fetchMock = stubFetch({
      [SESSION]: () =>
        ++calls === 1 ? new Response(null, { status: 503 }) : opened(),
      [ME]: notLoggedIn,
    })
    const router = renderRoute(`/h/${TOKEN}`)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Something went wrong opening your invitation. Please try again.',
    )
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/welcome'))
    expect(
      fetchMock.mock.calls.filter(([url]) => url === SESSION),
    ).toHaveLength(2)
  })

  it('treats a network failure like a server error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    )
    renderRoute(`/h/${TOKEN}`)

    expect(
      await screen.findByRole('button', { name: 'Try again' }),
    ).toBeInTheDocument()
  })

  it('gives up after 20 seconds without a response, so a cold start is not a dead end', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            )
          }),
      ),
    )
    renderRoute(`/h/${TOKEN}`)

    await vi.advanceTimersByTimeAsync(20_000)

    expect(
      await screen.findByRole('button', { name: 'Try again' }),
    ).toBeInTheDocument()
  })

  it('posts only once under StrictMode', async () => {
    const fetchMock = stubFetch({ [SESSION]: opened, [ME]: notLoggedIn })
    const router = createMemoryRouter(routes, {
      initialEntries: [`/h/${TOKEN}`],
    })
    render(
      <StrictMode>
        <QueryClientProvider
          client={
            new QueryClient({ defaultOptions: { queries: { retry: false } } })
          }
        >
          <RouterProvider router={router} />
        </QueryClientProvider>
      </StrictMode>,
    )

    await waitFor(() => expect(router.state.location.pathname).toBe('/welcome'))
    expect(
      fetchMock.mock.calls.filter(([url]) => url === SESSION),
    ).toHaveLength(1)
  })

  it('clears cached household answers, so a new link shows the new household', async () => {
    stubFetch({ [SESSION]: opened, [ME]: notLoggedIn })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(['household', 'me'], { display_name: 'Old' })
    const router = createMemoryRouter(routes, {
      initialEntries: [`/h/${TOKEN}`],
    })
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )

    await waitFor(() => expect(router.state.location.pathname).toBe('/welcome'))
    expect(queryClient.getQueryData(['household', 'me'])).toBeUndefined()
  })

  it('resets household views that are already mounted, so they show the new household', async () => {
    let opened_ = false
    const fetchMock = vi.fn(async (url: string) => {
      if (url === SESSION) {
        opened_ = true
        return opened()
      }
      if (url === ME) {
        return Response.json({
          display_name: opened_ ? 'The Roe Family' : 'The Doe Family',
          has_address: false,
        })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)
    function Consumer() {
      const me = useHousehold()
      return <p>{me.data ? `Hello ${me.data.display_name}` : 'No household'}</p>
    }
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(['household', 'me'], {
      id: 1,
      display_name: 'The Doe Family',
      has_address: false,
    })
    const router = createMemoryRouter(routes, {
      initialEntries: [`/h/${TOKEN}`],
    })
    render(
      <QueryClientProvider client={queryClient}>
        <Consumer />
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Hello The Roe Family')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith(ME, expect.anything())
  })
})
