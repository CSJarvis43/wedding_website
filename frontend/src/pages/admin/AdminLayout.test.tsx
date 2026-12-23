import { screen, within } from '@testing-library/react'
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
