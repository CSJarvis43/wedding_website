import { screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderRoute } from '../../test/renderRoute'
import { stubFetch } from '../../test/stubFetch'

afterEach(() => {
  vi.unstubAllGlobals()
})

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
})
