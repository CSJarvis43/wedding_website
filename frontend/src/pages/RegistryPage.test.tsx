import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { RegistryItem, RegistryPage as Page } from '@/lib/registry'
import { renderRoute } from '@/test/renderRoute'
import { stubFetch } from '@/test/stubFetch'
import { stubMatchMedia } from '@/test/stubMatchMedia'

import { RegistryPage } from './RegistryPage'

const PAGE_0 = '/api/registry/items?offset=0&limit=10'
const PAGE_10 = '/api/registry/items?offset=10&limit=10'
const PAGE_20 = '/api/registry/items?offset=20&limit=10'

function makeItem(id: number, overrides: Partial<RegistryItem> = {}) {
  return {
    id,
    name: `Gift ${id}`,
    note: null,
    price_cents: null,
    store_url: 'https://store.example.com/gift',
    image_url: null,
    desired: 1,
    claimed: 0,
    ...overrides,
  }
}

function makePage(from: number, count: number, next: number | null): Page {
  return {
    items: Array.from({ length: count }, (_, n) => makeItem(from + n)),
    next_offset: next,
  }
}

const ok = (page: Page) => () => Response.json(page)
const failed = () => Response.json({ detail: 'nope' }, { status: 500 })

const ME = '/api/household/me'
const CLAIMS = '/api/household/registry/claims'

const signedOut = () =>
  Response.json({ detail: 'Open your personal link' }, { status: 401 })
const signedIn = () =>
  Response.json({ id: 1, display_name: 'The Doe Family', has_address: false })

// The public list's tests don't care who is looking, so the browser is signed out.
const stubRegistry = (handlers: Parameters<typeof stubFetch>[0]) =>
  stubFetch({ [ME]: signedOut, ...handlers })

const callsTo = (fetchMock: ReturnType<typeof stubFetch>, prefix: string) =>
  fetchMock.mock.calls.filter(([url]) => url.startsWith(prefix)).length
const listCalls = (fetchMock: ReturnType<typeof stubFetch>) =>
  callsTo(fetchMock, '/api/registry/')

// A stand-in for IntersectionObserver that tests fire by hand. Like the real one, a
// disconnected observer never reports.
class FakeObserver {
  static all: FakeObserver[] = []
  disconnected = false
  callback: (entries: unknown[]) => void
  constructor(callback: (entries: unknown[]) => void) {
    this.callback = callback
    FakeObserver.all.push(this)
  }
  observe() {}
  unobserve() {}
  disconnect() {
    this.disconnected = true
  }
  static live() {
    return FakeObserver.all.filter((o) => !o.disconnected)
  }
  static trigger(isIntersecting: boolean) {
    act(() => {
      for (const o of FakeObserver.live()) o.callback([{ isIntersecting }])
    })
  }
}

function renderPage(
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  }),
) {
  return render(
    <QueryClientProvider client={queryClient}>
      <RegistryPage />
    </QueryClientProvider>,
  )
}

const names = () =>
  screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)

beforeEach(() => {
  FakeObserver.all = []
  vi.stubGlobal('IntersectionObserver', FakeObserver)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('RegistryPage', () => {
  it('shows a loading state, then the first page in order with Show more', async () => {
    stubRegistry({ [PAGE_0]: ok(makePage(1, 10, 10)) })
    renderPage()

    expect(screen.getByText('Loading…')).toBeInTheDocument()
    expect(await screen.findByText('Gift 1')).toBeInTheDocument()
    expect(names()).toEqual(
      Array.from({ length: 10 }, (_, n) => `Gift ${n + 1}`),
    )
    expect(
      screen.getByRole('button', { name: 'Show more' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 1, name: 'Registry' }),
    ).toBeInTheDocument()
  })

  it('loads the next page when the end of the list scrolls into view, once', async () => {
    let release: (r: Response) => void = () => {}
    const pending = new Promise<Response>((resolve) => (release = resolve))
    const fetchMock = stubRegistry({
      [PAGE_0]: ok(makePage(1, 10, 10)),
      [PAGE_10]: () => pending as unknown as Response,
    })
    renderPage()
    await screen.findByText('Gift 1')

    FakeObserver.trigger(false)
    expect(listCalls(fetchMock)).toBe(1)

    FakeObserver.trigger(true)
    await waitFor(() => expect(listCalls(fetchMock)).toBe(2))
    // In flight: the sentinel isn't watched, so scrolling again asks for nothing.
    FakeObserver.trigger(true)
    expect(listCalls(fetchMock)).toBe(2)

    release(Response.json(makePage(11, 10, 20)))
    expect(await screen.findByText('Gift 20')).toBeInTheDocument()
    expect(names()).toHaveLength(20)
  })

  it('keeps loading as the guest keeps scrolling', async () => {
    stubRegistry({
      [PAGE_0]: ok(makePage(1, 10, 10)),
      [PAGE_10]: ok(makePage(11, 10, 20)),
      [PAGE_20]: ok(makePage(21, 3, null)),
    })
    renderPage()
    await screen.findByText('Gift 1')

    FakeObserver.trigger(true)
    await screen.findByText('Gift 20')
    FakeObserver.trigger(true)
    expect(await screen.findByText('Gift 23')).toBeInTheDocument()
  })

  it('loads the next page from the Show more button, and stops after the last', async () => {
    const user = userEvent.setup()
    const fetchMock = stubRegistry({
      [PAGE_0]: ok(makePage(1, 10, 10)),
      [PAGE_10]: ok(makePage(11, 2, null)),
    })
    renderPage()
    await screen.findByText('Gift 1')

    await user.click(screen.getByRole('button', { name: 'Show more' }))

    expect(await screen.findByText('Gift 12')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Show more' }),
    ).not.toBeInTheDocument()
    expect(FakeObserver.live()).toHaveLength(0)
    expect(listCalls(fetchMock)).toBe(2)
  })

  it('does not show an item twice when pages overlap', async () => {
    const user = userEvent.setup()
    stubRegistry({
      [PAGE_0]: ok(makePage(1, 10, 10)),
      [PAGE_10]: ok(makePage(10, 3, null)),
    })
    renderPage()
    await screen.findByText('Gift 1')

    await user.click(screen.getByRole('button', { name: 'Show more' }))

    await screen.findByText('Gift 12')
    expect(screen.getAllByText('Gift 10')).toHaveLength(1)
    expect(names()).toHaveLength(12)
  })

  it('says so when the registry is empty', async () => {
    stubRegistry({ [PAGE_0]: ok({ items: [], next_offset: null }) })
    renderPage()

    expect(
      await screen.findByText("The registry isn't up yet. Check back soon."),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Show more' }),
    ).not.toBeInTheDocument()
  })

  it('shows an error with Try again when the first page fails', async () => {
    const user = userEvent.setup()
    let answer = failed
    const fetchMock = stubRegistry({ [PAGE_0]: () => answer() })
    renderPage()

    expect(await screen.findByRole('alert')).toBeInTheDocument()

    answer = () => Response.json(makePage(1, 2, null))
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Gift 1')).toBeInTheDocument()
    expect(listCalls(fetchMock)).toBe(2)
  })

  it('keeps the loaded items when the next page fails', async () => {
    const user = userEvent.setup()
    stubRegistry({
      [PAGE_0]: ok(makePage(1, 10, 10)),
      [PAGE_10]: failed,
    })
    renderPage()
    await screen.findByText('Gift 1')

    await user.click(screen.getByRole('button', { name: 'Show more' }))

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(names()).toHaveLength(10)
    expect(
      screen.getByRole('button', { name: 'Show more' }),
    ).toBeInTheDocument()
  })

  it('works without IntersectionObserver', async () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    const user = userEvent.setup()
    stubRegistry({
      [PAGE_0]: ok(makePage(1, 10, 10)),
      [PAGE_10]: ok(makePage(11, 1, null)),
    })
    renderPage()
    await screen.findByText('Gift 1')

    await user.click(screen.getByRole('button', { name: 'Show more' }))

    expect(await screen.findByText('Gift 11')).toBeInTheDocument()
  })

  it('disconnects the observer when the page goes away', async () => {
    stubRegistry({ [PAGE_0]: ok(makePage(1, 10, 10)) })
    const { unmount } = renderPage()
    await screen.findByText('Gift 1')
    expect(FakeObserver.live().length).toBeGreaterThan(0)

    unmount()

    expect(FakeObserver.live()).toHaveLength(0)
  })
})

const claim = (id: number, itemId: number, quantity: number) => ({
  id,
  item_id: itemId,
  quantity,
  created_at: '2027-01-01T00:00:00Z',
})

const claimsOf =
  (claims: ReturnType<typeof claim>[], hidden = false) =>
  () =>
    Response.json({ claims, hidden_for_admin: hidden })

const onePage = () =>
  Response.json({
    items: [makeItem(1, { desired: 4, claimed: 4 }), makeItem(2)],
    next_offset: null,
  })

const ADMIN_NOTE =
  "You're signed in to the admin dashboard, so claims are hidden here."

describe("a household's own claims", () => {
  it('counts them on the card instead of saying Purchased', async () => {
    stubFetch({
      [ME]: signedIn,
      // Item 99 was removed or isn't loaded: its claim matches no card.
      [CLAIMS]: claimsOf([claim(1, 1, 1), claim(2, 1, 2), claim(3, 99, 5)]),
      [PAGE_0]: onePage,
    })
    renderPage()

    expect(await screen.findByText('Yours (3)')).toBeInTheDocument()
    expect(screen.queryByText('Purchased')).not.toBeInTheDocument()
    expect(screen.getAllByText(/^Yours/)).toHaveLength(1)
    expect(screen.queryByText(ADMIN_NOTE)).not.toBeInTheDocument()
  })

  it('tells an admin browser that claims are hidden, and shows no tag', async () => {
    stubFetch({
      [ME]: signedIn,
      [CLAIMS]: claimsOf([], true),
      [PAGE_0]: onePage,
    })
    renderPage()

    expect(await screen.findByText(ADMIN_NOTE)).toBeInTheDocument()
    expect(screen.queryByText(/^Yours/)).not.toBeInTheDocument()
    expect(screen.getByText('Purchased')).toBeInTheDocument()
  })

  it('offers a signed-out guest to claim, and asks for no claims', async () => {
    let me: () => Response | Promise<Response> = signedOut
    const fetchMock = stubFetch({ [ME]: () => me(), [PAGE_0]: onePage })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    renderPage(queryClient)

    expect(
      await screen.findByRole('button', { name: "I'll get this" }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/personal link/)).not.toBeInTheDocument()
    expect(callsTo(fetchMock, CLAIMS)).toBe(0)

    me = () => new Promise<Response>(() => {})
    act(() => void queryClient.refetchQueries({ queryKey: ['household'] }))
    await waitFor(() => expect(callsTo(fetchMock, ME)).toBe(2))
    // Let TanStack's timer tell the page that the refetch started.
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))

    expect(callsTo(fetchMock, CLAIMS)).toBe(0)
  })

  it('resets the household once when the claims say the sign-in ended', async () => {
    // Answers that take a moment, as real ones do. Instant ones let a reset cancel the next
    // round before it shows, which would hide a loop.
    const later = (reply: () => Response) => () =>
      new Promise<Response>((resolve) => setTimeout(() => resolve(reply()), 5))
    const fetchMock = stubFetch({
      [ME]: later(signedIn),
      [CLAIMS]: later(signedOut),
      [PAGE_0]: onePage,
    })
    renderPage()

    await waitFor(() => expect(callsTo(fetchMock, ME)).toBe(2))
    await act(() => new Promise((resolve) => setTimeout(resolve, 150)))

    expect(callsTo(fetchMock, ME)).toBe(2)
    expect(callsTo(fetchMock, CLAIMS)).toBeLessThanOrEqual(2)
    expect(screen.queryByText(/^Yours/)).not.toBeInTheDocument()
  })

  it('resets again if the sign-in ends after the claims had loaded', async () => {
    let me = signedIn
    let claims = claimsOf([claim(1, 1, 2)])
    const fetchMock = stubFetch({
      [ME]: () => me(),
      [CLAIMS]: () => claims(),
      [PAGE_0]: onePage,
    })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    renderPage(queryClient)
    await screen.findByText('Yours (2)')
    const again = () =>
      act(() =>
        queryClient.refetchQueries({ queryKey: ['household', 'claims'] }),
      )

    // Refused once, then signed in again.
    claims = signedOut
    me = signedOut
    await again()
    await waitFor(() => expect(callsTo(fetchMock, ME)).toBe(2))
    me = signedIn
    claims = claimsOf([claim(1, 1, 2)])
    await act(() => queryClient.resetQueries({ queryKey: ['household'] }))
    await screen.findByText('Yours (2)')
    const asked = callsTo(fetchMock, ME)

    // And refused a second time, with /me not yet asked.
    claims = signedOut
    me = signedOut
    await again()

    await waitFor(() => expect(callsTo(fetchMock, ME)).toBe(asked + 1))
  })

  it('offers to try again when the claims fail to load', async () => {
    const user = userEvent.setup()
    let claims: () => Response = failed
    stubFetch({ [ME]: signedIn, [CLAIMS]: () => claims(), [PAGE_0]: onePage })
    renderPage()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't load your claims. Try again.",
    )
    expect(screen.queryByText(/^Yours/)).not.toBeInTheDocument()

    claims = claimsOf([claim(1, 1, 2)])
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Yours (2)')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('loading more while the list refreshes', () => {
  it.each([
    ['the list scrolls into view', () => FakeObserver.trigger(true)],
    [
      'Show more is pressed',
      () => fireEvent.click(screen.getByRole('button', { name: 'Show more' })),
    ],
  ])('keeps a claim’s refresh when %s', async (_name, loadMore) => {
    let claimed = false
    let release: (response: Response) => void = () => {}
    const refreshed = () =>
      Response.json({
        items: [makeItem(1, { desired: 4, claimed: 1 })],
        next_offset: 10,
      })
    const first = () =>
      claimed
        ? new Promise<Response>((resolve) => (release = resolve))
        : Response.json({
            items: [makeItem(1, { desired: 4 })],
            next_offset: 10,
          })
    const fetchMock = stubFetch({
      [ME]: signedIn,
      [CLAIMS]: (init) => {
        if (init?.method === 'POST') {
          claimed = true
          return Response.json({}, { status: 201 })
        }
        return claimsOf(claimed ? [claim(1, 1, 1)] : [])()
      },
      [PAGE_0]: first,
      [PAGE_10]: ok(makePage(11, 1, null)),
    })
    renderPage()
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole('button', { name: "I'll get this" }),
    )
    await user.click(
      await screen.findByRole('button', { name: "Yes, I'll get this" }),
    )
    await waitFor(() => expect(listCalls(fetchMock)).toBe(2))
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    // The dialog can be closed while the refresh is out, which uncovers the button.
    await user.click(screen.getByRole('button', { name: 'Close' }))
    const live = FakeObserver.live().length

    loadMore()
    release(refreshed())

    expect(await screen.findByText('3 of 4 still needed')).toBeInTheDocument()
    expect(callsTo(fetchMock, PAGE_10)).toBe(0)
    // Not watched while refreshing, and watched again afterwards.
    expect(live).toBe(0)
    await waitFor(() => expect(FakeObserver.live()).toHaveLength(1))
    FakeObserver.trigger(true)
    expect(await screen.findByText('Gift 11')).toBeInTheDocument()
  })
})

describe('the /registry route', () => {
  it('opens in the guest layout, with a Registry link in the header', async () => {
    stubMatchMedia()
    stubFetch({
      [ME]: signedOut,
      [PAGE_0]: ok(makePage(1, 2, null)),
    })
    renderRoute('/registry')

    expect(await screen.findByText('Gift 1')).toBeInTheDocument()
    const links = screen.getAllByRole('link', { name: 'Registry' })
    expect(links[0]).toHaveAttribute('href', '/registry')
  })
})

describe('RegistryPage: a claim on a removed gift', () => {
  it('is named as no longer listed, and can be undone', async () => {
    const removed = { ...claim(7, 99, 1), removed_item_name: 'Old kettle' }
    let undone = false
    const fetchMock = stubFetch({
      [ME]: signedIn,
      [PAGE_0]: ok(makePage(1, 1, null)),
      [CLAIMS]: () => claimsOf(undone ? [] : [removed])(),
      [`${CLAIMS}/7?household_id=1`]: () => {
        undone = true
        return new Response(null, { status: 204 })
      },
    })
    renderPage()
    const user = userEvent.setup()
    const list = await screen.findByRole('list', {
      name: 'Claimed, but no longer listed',
    })
    expect(list).toHaveTextContent('Old kettle')

    await user.click(
      within(list).getByRole('button', { name: 'Undo Old kettle' }),
    )
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Undo',
      }),
    )

    await waitFor(() => expect(screen.queryByText('Old kettle')).toBeNull())
    expect(callsTo(fetchMock, `${CLAIMS}/7`)).toBe(1)
  })
})

describe('RegistryPage: every gift removed', () => {
  it('does not call the registry unready above a claimed gift', async () => {
    const removed = { ...claim(7, 99, 1), removed_item_name: 'Old kettle' }
    stubFetch({
      [ME]: signedIn,
      [PAGE_0]: ok(makePage(1, 0, null)),
      [CLAIMS]: claimsOf([removed]),
    })
    renderPage()

    await screen.findByRole('list', { name: 'Claimed, but no longer listed' })

    expect(screen.queryByText(/isn't up yet/)).toBeNull()
  })
})
