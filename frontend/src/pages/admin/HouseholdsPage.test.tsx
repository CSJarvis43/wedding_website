import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderRoute } from '../../test/renderRoute'
import { stubFetch } from '../../test/stubFetch'

const me = () => Response.json({ email: 'admin@example.com' })

const MIXED = [
  {
    id: 1,
    display_name: 'Jane Doe & John Doe',
    guest_count: 2,
    has_address: true,
  },
  { id: 2, display_name: 'Jane Roe', guest_count: 1, has_address: false },
  { id: 3, display_name: 'Richard Roe', guest_count: 3, has_address: false },
]

async function summaryItems() {
  const summary = await screen.findByRole('list', { name: 'Summary' })
  return within(summary)
    .getAllByRole('listitem')
    .map((item) => item.textContent)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('HouseholdsPage', () => {
  it('links to both imports', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/households': () => Response.json([]),
    })
    renderRoute('/admin')

    expect(
      await screen.findByRole('link', { name: 'Import Postable addresses' }),
    ).toHaveAttribute('href', '/admin/import/postable')
    expect(
      screen.getByRole('link', { name: 'Import guest list' }),
    ).toHaveAttribute('href', '/admin/import')
  })

  it('lists each household with its guest count and address status', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/households': () =>
        Response.json([
          {
            id: 1,
            display_name: 'Jane Doe & John Doe',
            guest_count: 2,
            has_address: true,
          },
          {
            id: 2,
            display_name: 'Richard Roe',
            guest_count: 1,
            has_address: false,
          },
        ]),
    })
    renderRoute('/admin')

    const does = await screen.findByRole('row', { name: /Jane Doe & John Doe/ })
    expect(within(does).getByText('2')).toBeInTheDocument()
    expect(within(does).getByText('Address on file')).toBeInTheDocument()
    const roe = screen.getByRole('row', { name: /Richard Roe/ })
    expect(within(roe).getByText('1')).toBeInTheDocument()
    expect(within(roe).getByText('Waiting')).toBeInTheDocument()
    expect(
      screen.getByRole('columnheader', { name: 'Household' }),
    ).toBeInTheDocument()
  })

  it('links each household name to its page', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/households': () =>
        Response.json([
          {
            id: 7,
            display_name: 'Jane Doe & John Doe',
            guest_count: 2,
            has_address: true,
          },
        ]),
    })
    renderRoute('/admin')

    expect(
      await screen.findByRole('link', { name: 'Jane Doe & John Doe' }),
    ).toHaveAttribute('href', '/admin/households/7')
  })

  it('says so when there are no households yet', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/households': () => Response.json([]),
    })
    renderRoute('/admin')

    expect(await screen.findByText('No households yet.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('totals the households, guests and those waiting for an address', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/households': () => Response.json(MIXED),
    })
    renderRoute('/admin')

    expect(await summaryItems()).toEqual([
      '3 households',
      '6 guests',
      '2 waiting for an address',
    ])
  })

  it('has no totals when there are no households', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/households': () => Response.json([]),
    })
    renderRoute('/admin')

    await screen.findByText('No households yet.')
    expect(
      screen.queryByRole('list', { name: 'Summary' }),
    ).not.toBeInTheDocument()
  })

  it('logs out and returns to the login page', async () => {
    let loggedIn = true
    const fetchMock = stubFetch({
      '/api/admin/me': () =>
        loggedIn ? me() : Response.json({ detail: 'x' }, { status: 401 }),
      '/api/admin/households': () => Response.json([]),
      '/api/admin/logout': () => {
        loggedIn = false
        return new Response(null, { status: 204 })
      },
    })
    const router = renderRoute('/admin')

    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'Log out' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/logout',
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('goes to the login page when the session has ended', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/households': () =>
        Response.json({ detail: 'Not logged in' }, { status: 401 }),
    })
    const router = renderRoute('/admin')

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )
  })

  it('gives the load error an icon', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/households': () =>
        Response.json({ detail: 'x' }, { status: 500 }),
    })
    renderRoute('/admin')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("Couldn't load the households. Try again.")
    expect(alert.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('says so when logging out fails, and stays on the page', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/households': () => Response.json([]),
      '/api/admin/logout': () =>
        Response.json({ detail: 'x' }, { status: 500 }),
    })
    const router = renderRoute('/admin')

    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'Log out' }))

    expect(
      await screen.findByText("Couldn't log out. Try again."),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/admin')
  })
})
