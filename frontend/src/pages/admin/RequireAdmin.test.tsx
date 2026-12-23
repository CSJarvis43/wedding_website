import { focusManager } from '@tanstack/react-query'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderRoute } from '../../test/renderRoute'
import { stubFetch } from '../../test/stubFetch'

afterEach(() => {
  vi.unstubAllGlobals()
  focusManager.setFocused(undefined)
})

// The window losing focus and getting it back, which checks the sign-in again.
function refocus() {
  act(() => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
  })
}

describe('RequireAdmin', () => {
  it('sends a logged-out visitor to the login page', async () => {
    stubFetch({
      '/api/admin/me': () =>
        Response.json({ detail: 'Not logged in' }, { status: 401 }),
    })
    const router = renderRoute('/admin')

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )
    expect(screen.getByRole('heading', { name: 'Log in' })).toBeInTheDocument()
  })

  it('says so, with an icon, when the server cannot be reached', async () => {
    stubFetch({
      '/api/admin/me': () => Response.json({ detail: 'x' }, { status: 500 }),
    })
    renderRoute('/admin')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("Couldn't reach the server. Try again.")
    expect(alert.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('shows the admin page to a logged-in admin', async () => {
    stubFetch({
      '/api/admin/me': () => Response.json({ email: 'admin@example.com' }),
      '/api/admin/households': () => Response.json([]),
    })
    const router = renderRoute('/admin')

    expect(
      await screen.findByRole('heading', { name: 'Households' }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/admin')
  })

  it.each([
    [500, 'the server fails'],
    [503, 'the server is restarting'],
  ])(
    'keeps the page and what was typed when a later check gets %i (%s)',
    async (status) => {
      let checks = 0
      stubFetch({
        '/api/admin/me': () =>
          ++checks === 1
            ? Response.json({ email: 'admin@example.com' })
            : Response.json({ detail: 'x' }, { status }),
        '/api/admin/households': () =>
          Response.json([
            {
              id: 1,
              display_name: 'The Doe Family',
              guest_count: 2,
              has_address: true,
            },
          ]),
      })
      renderRoute('/admin')
      const search = await screen.findByLabelText('Find a household')
      await userEvent.type(search, 'Doe')

      refocus()
      await waitFor(() => expect(checks).toBeGreaterThan(1))
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)))

      expect(screen.queryByText(/Couldn't reach the server/)).toBeNull()
      expect(screen.getByLabelText('Find a household')).toHaveValue('Doe')
    },
  )

  it('still goes to login when a later check says signed out', async () => {
    let checks = 0
    stubFetch({
      '/api/admin/me': () =>
        ++checks === 1
          ? Response.json({ email: 'admin@example.com' })
          : Response.json({ detail: 'x' }, { status: 401 }),
      '/api/admin/households': () => Response.json([]),
    })
    const router = renderRoute('/admin')
    await screen.findByRole('heading', { name: 'Households' })

    refocus()

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )
  })
})
