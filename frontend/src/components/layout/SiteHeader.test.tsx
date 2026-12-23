import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useHousehold } from '@/lib/useHousehold'

import { SiteHeader } from './SiteHeader'

const ME = '/api/household/me'
const SIGNOUT = '/api/household/signout'
const SIGNED_OUT_LABEL = 'Not you? Sign out'
const links = [{ to: '/schedule', label: 'Schedule' }]

const doe = () =>
  Response.json({ id: 1, display_name: 'The Doe Family', has_address: false })
const notLoggedIn = () =>
  Response.json({ detail: 'Open your personal link' }, { status: 401 })

// A fetch that behaves like the server: /me answers 200 until sign-out is posted, then 401.
function stubServer(
  signout: () => Promise<Response> = () =>
    Promise.resolve(new Response(null, { status: 204 })),
) {
  let signedIn = true
  const fetchMock = vi.fn<
    (url: string, init?: RequestInit) => Promise<Response>
  >(async (url) => {
    if (url === ME) return signedIn ? doe() : notLoggedIn()
    if (url === SIGNOUT) {
      signedIn = false
      return signout()
    }
    throw new Error(`Unexpected fetch: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function Consumer() {
  const me = useHousehold()
  return <p>{me.data ? `Hello ${me.data.display_name}` : 'No household'}</p>
}

function renderHeader(extra?: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <SiteHeader links={links} rsvpTo="/rsvp" />
        {extra}
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return queryClient
}

afterEach(() => vi.unstubAllGlobals())

describe('SiteHeader signed-in row', () => {
  it('shows who is signed in, outside the nav', async () => {
    stubServer()
    renderHeader()

    const row = await screen.findByText('Signed in as', { exact: false })
    expect(row).toHaveTextContent('Signed in as The Doe Family')
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(nav).not.toContainElement(row)
    const button = screen.getByRole('button', { name: SIGNED_OUT_LABEL })
    expect(nav).not.toContainElement(button)
  })

  it('shows nothing extra when nobody is signed in', async () => {
    const fetchMock = vi.fn(async () => notLoggedIn())
    vi.stubGlobal('fetch', fetchMock)
    renderHeader()

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByText(/Signed in as/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Sign out/)).not.toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(within(nav).getByRole('link', { name: 'RSVP' })).toBeInTheDocument()
  })

  it('posts the sign-out and removes the indicator and cached household data', async () => {
    const fetchMock = stubServer()
    const user = userEvent.setup()
    const queryClient = renderHeader()
    queryClient.setQueryData(['household', 'registry-claims'], ['x'])
    await screen.findByText(/Signed in as/)

    await user.click(screen.getByRole('button', { name: SIGNED_OUT_LABEL }))

    await waitFor(() =>
      expect(screen.queryByText(/Signed in as/)).not.toBeInTheDocument(),
    )
    expect(fetchMock).toHaveBeenCalledWith(
      SIGNOUT,
      expect.objectContaining({ method: 'POST' }),
    )
    expect(
      queryClient.getQueryData(['household', 'registry-claims']),
    ).toBeUndefined()
  })

  it('updates other mounted household views, not just the header', async () => {
    stubServer()
    const user = userEvent.setup()
    renderHeader(<Consumer />)
    await screen.findByText('Hello The Doe Family')

    await user.click(screen.getByRole('button', { name: SIGNED_OUT_LABEL }))

    expect(await screen.findByText('No household')).toBeInTheDocument()
  })

  it('still hides the indicator when the sign-out request fails', async () => {
    stubServer(() => Promise.reject(new TypeError('network down')))
    const user = userEvent.setup()
    renderHeader()
    await screen.findByText(/Signed in as/)

    await user.click(screen.getByRole('button', { name: SIGNED_OUT_LABEL }))

    await waitFor(() =>
      expect(screen.queryByText(/Signed in as/)).not.toBeInTheDocument(),
    )
  })

  it('disables the button and says so while signing out', async () => {
    stubServer(() => new Promise(() => {}))
    const user = userEvent.setup()
    renderHeader()
    await screen.findByText(/Signed in as/)

    await user.click(screen.getByRole('button', { name: SIGNED_OUT_LABEL }))

    const pending = await screen.findByRole('button', { name: 'Signing out…' })
    expect(pending).toBeDisabled()
  })
})

describe('SiteHeader sign-out with no connection', () => {
  it('keeps the name and says it did not sign out', async () => {
    let offline = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (offline || url === SIGNOUT) {
          offline = true
          throw new TypeError('Failed to fetch')
        }
        return doe()
      }),
    )
    const user = userEvent.setup()
    renderHeader()
    await screen.findByText(/Signed in as/)

    await user.click(screen.getByRole('button', { name: SIGNED_OUT_LABEL }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't sign out. Check your connection and try again.",
    )
    expect(screen.getByText('The Doe Family')).toBeInTheDocument()
  })
})
