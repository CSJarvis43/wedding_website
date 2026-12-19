import { screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderRoute } from '@/test/renderRoute'
import { stubMatchMedia } from '@/test/stubMatchMedia'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('NotFoundPage', () => {
  it('shows a not-found page inside the guest layout for an unknown URL', () => {
    stubMatchMedia()
    // /rsvp is linked from the header before the RSVP page exists.
    renderRoute('/rsvp')

    const main = screen.getByRole('main')
    expect(
      within(main).getByRole('heading', { level: 1, name: 'Page not found' }),
    ).toBeInTheDocument()
    expect(
      within(main).getByRole('link', { name: 'Back to the home page' }),
    ).toHaveAttribute('href', '/')
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
    expect(screen.getByRole('contentinfo')).toBeInTheDocument()
  })
})
