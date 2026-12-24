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
    maybe_count: 0,
    has_address: true,
  },
  {
    id: 2,
    display_name: 'Jane Roe',
    guest_count: 1,
    maybe_count: 0,
    has_address: false,
  },
  {
    id: 3,
    display_name: 'Richard Roe',
    guest_count: 3,
    maybe_count: 0,
    has_address: false,
  },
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
            maybe_count: 0,
            has_address: true,
          },
          {
            id: 2,
            display_name: 'Richard Roe',
            guest_count: 1,
            maybe_count: 0,
            has_address: false,
          },
        ]),
    })
    renderRoute('/admin')

    const does = await screen.findByRole('row', { name: /Jane Doe & John Doe/ })
    expect(within(does).getByText('2')).toBeInTheDocument()
    expect(within(does).getByText('On file')).toBeInTheDocument()
    const roe = screen.getByRole('row', { name: /Richard Roe/ })
    expect(within(roe).getByText('1')).toBeInTheDocument()
    expect(within(roe).getByText('Waiting')).toBeInTheDocument()
    expect(
      screen.getByRole('columnheader', { name: 'Household' }),
    ).toBeInTheDocument()
  })

  it('gives each status an icon, and the guest count under the name', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/households': () => Response.json(MIXED),
    })
    renderRoute('/admin')

    const does = await screen.findByRole('row', { name: /Jane Doe & John Doe/ })
    const jane = screen.getByRole('row', { name: /Jane Roe/ })
    for (const status of [
      within(does).getByText('On file'),
      within(jane).getByText('Waiting'),
    ]) {
      expect(status.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    }
    // Shown below 480px, where the Guests column is hidden.
    expect(within(does).getByRole('rowheader')).toHaveTextContent('2 guests')
    expect(within(jane).getByRole('rowheader')).toHaveTextContent('1 guest')
    expect(within(jane).getByRole('rowheader')).not.toHaveTextContent('guests')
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
            maybe_count: 0,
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

  describe('search and filter', () => {
    async function renderList() {
      stubFetch({
        '/api/admin/me': me,
        '/api/admin/households': () => Response.json(MIXED),
      })
      const router = renderRoute('/admin')
      await screen.findByRole('table')
      return { router, user: userEvent.setup() }
    }

    const names = () =>
      screen.queryAllByRole('link', { name: /Doe|Roe/ }).map((link) => {
        return link.textContent
      })
    const search = (user: ReturnType<typeof userEvent.setup>, text: string) =>
      user.type(
        screen.getByRole('searchbox', { name: 'Find a household' }),
        text,
      )
    const show = (user: ReturnType<typeof userEvent.setup>, choice: string) =>
      user.click(screen.getByRole('radio', { name: choice }))

    it('narrows the rows by name, ignoring case and outer spaces', async () => {
      const { user } = await renderList()

      await search(user, '  jANE ')

      expect(names()).toEqual(['Jane Doe & John Doe', 'Jane Roe'])
    })

    it('narrows the rows by whether an address is on file', async () => {
      const { user } = await renderList()
      expect(screen.getByRole('group', { name: 'Address' })).toBeInTheDocument()
      expect(screen.getByRole('radio', { name: 'All' })).toBeChecked()

      await show(user, 'Waiting')
      expect(names()).toEqual(['Jane Roe', 'Richard Roe'])
      await show(user, 'On file')
      expect(names()).toEqual(['Jane Doe & John Doe'])
      await show(user, 'All')
      expect(names()).toHaveLength(3)
    })

    it('combines the search and the filter, leaving the totals and URL alone', async () => {
      const { router, user } = await renderList()

      await search(user, 'jane')
      await show(user, 'Waiting')

      expect(names()).toEqual(['Jane Roe'])
      expect(await summaryItems()).toEqual([
        '3 households',
        '6 guests',
        '2 waiting for an address',
      ])
      expect(router.state.location.pathname).toBe('/admin')
      expect(router.state.location.search).toBe('')
    })

    it('says so when nothing matches', async () => {
      const { user } = await renderList()

      await search(user, 'nobody')

      const table = within(screen.getByRole('table'))
      expect(table.getByText('No households match.')).toBeInTheDocument()
      expect(names()).toEqual([])
    })

    it('announces that nothing matches, and says nothing otherwise', async () => {
      const { user } = await renderList()
      // Rendered before there is anything to say, or screen readers miss the change.
      const status = screen.getByRole('status')
      expect(status).toBeEmptyDOMElement()

      await search(user, 'jane')
      expect(status).toBeEmptyDOMElement()

      await search(user, 'zzz')
      expect(status).toHaveTextContent('No households match.')

      await user.clear(screen.getByRole('searchbox'))
      expect(status).toBeEmptyDOMElement()
    })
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

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't log out. Try again.",
    )
    expect(router.state.location.pathname).toBe('/admin')
  })

  it('counts maybe guests apart, and does not chase a hidden household', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/households': () =>
        Response.json([
          {
            id: 1,
            display_name: 'Jane Doe & John Doe',
            guest_count: 1,
            maybe_count: 1,
            has_address: false,
          },
          {
            id: 2,
            display_name: 'Richard Roe',
            guest_count: 0,
            maybe_count: 2,
            has_address: false,
          },
        ]),
    })
    renderRoute('/admin')
    const user = userEvent.setup()

    expect(await summaryItems()).toEqual([
      '2 households',
      '1 guest',
      '3 maybe',
      '1 not invited yet',
      '1 waiting for an address',
    ])
    const mixed = screen.getByRole('row', { name: /Jane Doe/ })
    expect(within(mixed).getByText('Waiting')).toBeInTheDocument()
    expect(within(mixed).getByRole('rowheader')).toHaveTextContent(
      '1 guest, 1 maybe',
    )
    const hidden = screen.getByRole('row', { name: /Richard Roe/ })
    expect(within(hidden).getByText('Not invited yet')).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'Waiting' }))

    expect(screen.queryByRole('row', { name: /Richard Roe/ })).toBeNull()
    expect(screen.getByRole('row', { name: /Jane Doe/ })).toBeInTheDocument()
  })
})
