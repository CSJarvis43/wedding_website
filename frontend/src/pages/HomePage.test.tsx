import { render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DESKTOP } from '@/lib/mediaQueries'
import { stubMatchMedia } from '@/test/stubMatchMedia'

import { routes } from '../router'

function renderHome() {
  const router = createMemoryRouter(routes, { initialEntries: ['/'] })
  return render(<RouterProvider router={router} />)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('HomePage', () => {
  it('shows the couple and year at /', () => {
    stubMatchMedia()
    renderHome()

    expect(
      screen.getByRole('heading', { name: 'Charlie & Catie 2027' }),
    ).toBeInTheDocument()
  })

  it('sits in the guest layout, with the collage on desktop', () => {
    stubMatchMedia({ [DESKTOP]: true })
    const { container } = renderHome()

    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
    expect(screen.getByRole('main')).toContainElement(
      screen.getByRole('heading', { name: 'Charlie & Catie 2027' }),
    )
    expect(
      container.querySelectorAll('[data-slot="photo-collage"]'),
    ).toHaveLength(2)
  })
})
