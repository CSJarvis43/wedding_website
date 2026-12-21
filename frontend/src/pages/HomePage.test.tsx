import { screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DESKTOP } from '@/lib/mediaQueries'
import { renderRoute } from '@/test/renderRoute'
import { stubFetch } from '@/test/stubFetch'
import { stubMatchMedia } from '@/test/stubMatchMedia'

// The guest header asks who is signed in; nobody is here (401).
function renderHome() {
  stubFetch({
    '/api/household/me': () =>
      Response.json({ detail: 'Open your link' }, { status: 401 }),
  })
  renderRoute('/')
  return { container: document.body }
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
