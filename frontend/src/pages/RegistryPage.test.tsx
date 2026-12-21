import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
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

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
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
    stubFetch({ [PAGE_0]: ok(makePage(1, 10, 10)) })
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
    const fetchMock = stubFetch({
      [PAGE_0]: ok(makePage(1, 10, 10)),
      [PAGE_10]: () => pending as unknown as Response,
    })
    renderPage()
    await screen.findByText('Gift 1')

    FakeObserver.trigger(false)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    FakeObserver.trigger(true)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    // In flight: the sentinel isn't watched, so scrolling again asks for nothing.
    FakeObserver.trigger(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    release(Response.json(makePage(11, 10, 20)))
    expect(await screen.findByText('Gift 20')).toBeInTheDocument()
    expect(names()).toHaveLength(20)
  })

  it('keeps loading as the guest keeps scrolling', async () => {
    stubFetch({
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
    const fetchMock = stubFetch({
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
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not show an item twice when pages overlap', async () => {
    const user = userEvent.setup()
    stubFetch({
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
    stubFetch({ [PAGE_0]: ok({ items: [], next_offset: null }) })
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
    const fetchMock = stubFetch({ [PAGE_0]: () => answer() })
    renderPage()

    expect(await screen.findByRole('alert')).toBeInTheDocument()

    answer = () => Response.json(makePage(1, 2, null))
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Gift 1')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('keeps the loaded items when the next page fails', async () => {
    const user = userEvent.setup()
    stubFetch({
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
    stubFetch({
      [PAGE_0]: ok(makePage(1, 10, 10)),
      [PAGE_10]: ok(makePage(11, 1, null)),
    })
    renderPage()
    await screen.findByText('Gift 1')

    await user.click(screen.getByRole('button', { name: 'Show more' }))

    expect(await screen.findByText('Gift 11')).toBeInTheDocument()
  })

  it('disconnects the observer when the page goes away', async () => {
    stubFetch({ [PAGE_0]: ok(makePage(1, 10, 10)) })
    const { unmount } = renderPage()
    await screen.findByText('Gift 1')
    expect(FakeObserver.live().length).toBeGreaterThan(0)

    unmount()

    expect(FakeObserver.live()).toHaveLength(0)
  })
})

describe('the /registry route', () => {
  it('opens in the guest layout, with a Registry link in the header', async () => {
    stubMatchMedia()
    stubFetch({
      '/api/household/me': () =>
        Response.json({ detail: 'Open your personal link' }, { status: 401 }),
      [PAGE_0]: ok(makePage(1, 2, null)),
    })
    renderRoute('/registry')

    expect(await screen.findByText('Gift 1')).toBeInTheDocument()
    const links = screen.getAllByRole('link', { name: 'Registry' })
    expect(links[0]).toHaveAttribute('href', '/registry')
  })
})
