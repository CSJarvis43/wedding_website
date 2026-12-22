import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderRoute } from '../../test/renderRoute'
import { stubFetch } from '../../test/stubFetch'

const me = () => Response.json({ email: 'admin@example.com' })
const list = () =>
  Response.json({
    revealed: false,
    reveal_at: '2099-01-01T00:00:00Z',
    items: [],
  })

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
})
