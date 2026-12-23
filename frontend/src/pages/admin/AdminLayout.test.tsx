import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { historyPage } from '../../test/history'
import { renderRoute } from '../../test/renderRoute'
import { stubFetch } from '../../test/stubFetch'

const me = () => Response.json({ email: 'admin@example.com' })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('admin navigation', () => {
  it.each([
    '/admin',
    '/admin/households/7',
    '/admin/import',
    '/admin/import/postable',
  ])(
    'links to each section and marks Households current on %s',
    async (path) => {
      stubFetch({
        '/api/admin/me': me,
        '/api/admin/households': () => Response.json([]),
        '/api/admin/households/7': () =>
          Response.json({ detail: 'Household not found' }, { status: 404 }),
        '/api/admin/households/7/history': () => historyPage(),
      })
      renderRoute(path)

      const nav = await screen.findByRole('navigation', { name: 'Admin' })
      const households = within(nav).getByRole('link', { name: 'Households' })
      const registry = within(nav).getByRole('link', { name: 'Registry' })
      expect(households).toHaveAttribute('href', '/admin')
      expect(households).toHaveAttribute('aria-current', 'page')
      expect(registry).toHaveAttribute('href', '/admin/registry')
      expect(registry).not.toHaveAttribute('aria-current')
    },
  )
})

describe('logging out', () => {
  // What the pages ask for. An import page asks for nothing until a file is chosen.
  const api = {
    '/api/admin/me': me,
    '/api/admin/households': () => Response.json([]),
    '/api/admin/households/7': () =>
      Response.json({ detail: 'Household not found' }, { status: 404 }),
    '/api/admin/households/removed': () =>
      Response.json({ households: [], guests: [] }),
    '/api/admin/registry/items': () =>
      Response.json({
        revealed: false,
        reveal_at: '2099-01-01T00:00:00Z',
        items: [],
      }),
  }

  it.each([
    '/admin',
    '/admin/households/7',
    '/admin/import',
    '/admin/import/postable',
    '/admin/removed',
    '/admin/registry',
  ])('is offered on %s', async (path) => {
    stubFetch(api)
    renderRoute(path)

    expect(
      await screen.findByRole('button', { name: 'Log out' }),
    ).toBeInTheDocument()
  })

  it('is not offered on the login page', async () => {
    stubFetch({
      '/api/admin/me': () =>
        Response.json({ detail: 'Not logged in' }, { status: 401 }),
    })
    renderRoute('/admin/login')

    await screen.findByRole('button', { name: 'Log in' })
    expect(screen.queryByRole('button', { name: 'Log out' })).toBeNull()
  })

  it('says so when it fails on a page other than the list', async () => {
    stubFetch({
      ...api,
      '/api/admin/logout': () => new Response(null, { status: 500 }),
    })
    const router = renderRoute('/admin/import')

    await userEvent.click(
      await screen.findByRole('button', { name: 'Log out' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't log out. Try again.",
    )
    expect(router.state.location.pathname).toBe('/admin/import')
  })

  it('goes to the login page from a household page', async () => {
    let loggedIn = true
    stubFetch({
      ...api,
      '/api/admin/me': () =>
        loggedIn
          ? me()
          : Response.json({ detail: 'Not logged in' }, { status: 401 }),
      '/api/admin/logout': () => {
        loggedIn = false
        return new Response(null, { status: 204 })
      },
    })
    const router = renderRoute('/admin/households/7')

    await userEvent.click(
      await screen.findByRole('button', { name: 'Log out' }),
    )

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )
  })

  it('keeps the button focused and sends one request while logging out', async () => {
    let answer: (response: Response) => void = () => {}
    const fetchMock = stubFetch({
      ...api,
      '/api/admin/logout': () =>
        new Promise<Response>((resolve) => {
          answer = resolve
        }),
    })
    renderRoute('/admin/import')
    const button = await screen.findByRole('button', { name: 'Log out' })
    const sent = () =>
      fetchMock.mock.calls.filter(([url]) => url === '/api/admin/logout')

    button.focus()
    // Both in one tick, before the page has heard that the first is on its way.
    act(() => {
      fireEvent.click(button)
      fireEvent.click(button)
    })
    await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(button)

    // A natively disabled button would lose the focus in a browser.
    expect(button).not.toHaveAttribute('disabled')
    expect(button).toHaveFocus()
    expect(sent()).toHaveLength(1)

    act(() => answer(new Response(null, { status: 500 })))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't log out. Try again.",
    )
    expect(button).toHaveFocus()
    expect(button).not.toHaveAttribute('aria-disabled', 'true')
    // And it can be tried again.
    fireEvent.click(button)
    await waitFor(() => expect(sent()).toHaveLength(2))
  })
})
