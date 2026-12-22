import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AdminItem } from '../../lib/registry'
import { renderRoute } from '../../test/renderRoute'
import { stubFetch } from '../../test/stubFetch'

const me = () => Response.json({ email: 'admin@example.com' })

function item(id: number, name: string, changes: Partial<AdminItem> = {}) {
  return {
    id,
    name,
    note: null,
    price_cents: null,
    store_url: `https://store.example.com/item-${id}`,
    image_url: null,
    desired: 4,
    claimed: 0,
    position: id - 1,
    over_claimed: false,
    admin_marks: [],
    ...changes,
  }
}

function listOf(items: AdminItem[]) {
  return Response.json({
    revealed: false,
    reveal_at: '2099-01-01T00:00:00Z',
    items,
  })
}

const list = () => listOf([])

async function rows() {
  const items = await screen.findByRole('list', { name: 'Registry items' })
  return within(items).getAllByRole('listitem')
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('RegistryAdminPage', () => {
  it('sends a visitor who is not logged in to the login page', async () => {
    stubFetch({
      '/api/admin/me': () =>
        Response.json({ detail: 'Not logged in' }, { status: 401 }),
    })
    const router = renderRoute('/admin/registry')

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )
  })

  it('marks Registry current in the admin navigation', async () => {
    stubFetch({ '/api/admin/me': me, '/api/admin/registry/items': list })
    renderRoute('/admin/registry')

    const nav = await screen.findByRole('navigation', { name: 'Admin' })
    expect(within(nav).getByRole('link', { name: 'Registry' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(
      within(nav).getByRole('link', { name: 'Households' }),
    ).not.toHaveAttribute('aria-current')
    expect(
      screen.getByRole('heading', { level: 1, name: 'Registry' }),
    ).toBeInTheDocument()
  })

  it('lists the items in the served order with their details', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () =>
        listOf([
          item(3, 'Dutch oven', {
            note: 'Any color',
            price_cents: 35000,
          }),
          item(1, 'Bath towels', { desired: 2, claimed: 2 }),
          item(2, 'Cheese board', {
            claimed: 5,
            over_claimed: true,
          }),
        ]),
    })
    renderRoute('/admin/registry')

    const [oven, towels, board] = await rows()
    expect(
      within(oven).getByRole('heading', { name: 'Dutch oven' }),
    ).toBeInTheDocument()
    expect(within(oven).getByText('Any color')).toBeInTheDocument()
    expect(within(oven).getByText('$350.00')).toBeInTheDocument()
    expect(within(oven).getByText('0 of 4 claimed')).toBeInTheDocument()
    expect(within(towels).getByText('Bath towels')).toBeInTheDocument()
    expect(within(towels).getByText('2 of 2 claimed')).toBeInTheDocument()
    expect(within(towels).queryByText(/\$/)).toBeNull()
    expect(within(board).getByText('5 of 4 claimed')).toBeInTheDocument()
  })

  it('says so when there are no items', async () => {
    stubFetch({ '/api/admin/me': me, '/api/admin/registry/items': list })
    renderRoute('/admin/registry')

    expect(await screen.findByText('No items yet.')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Registry items' })).toBeNull()
  })

  it('shows an alert when the list fails to load', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () => new Response(null, { status: 500 }),
    })
    renderRoute('/admin/registry')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't load the registry. Try again.",
    )
  })

  it('goes to the login page when the session has expired', async () => {
    let loggedIn = true
    stubFetch({
      '/api/admin/me': () =>
        loggedIn
          ? me()
          : Response.json({ detail: 'Not logged in' }, { status: 401 }),
      '/api/admin/registry/items': () => {
        loggedIn = false
        return Response.json({ detail: 'Not logged in' }, { status: 401 })
      },
    })
    const router = renderRoute('/admin/registry')

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )
  })

  it('logs out from the registry page', async () => {
    let loggedIn = true
    stubFetch({
      '/api/admin/me': () =>
        loggedIn
          ? me()
          : Response.json({ detail: 'Not logged in' }, { status: 401 }),
      '/api/admin/registry/items': list,
      '/api/admin/logout': () => {
        loggedIn = false
        return new Response(null, { status: 204 })
      },
    })
    const router = renderRoute('/admin/registry')

    await userEvent.click(
      await screen.findByRole('button', { name: 'Log out' }),
    )

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )
  })
})
