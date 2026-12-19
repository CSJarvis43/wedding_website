import { screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DESKTOP } from '@/lib/mediaQueries'
import { renderRoute } from '@/test/renderRoute'
import { stubMatchMedia } from '@/test/stubMatchMedia'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('routes', () => {
  it('keeps admin pages out of the guest layout', async () => {
    stubMatchMedia({ [DESKTOP]: true })
    renderRoute('/admin/login')

    expect(await screen.findByLabelText('Email')).toBeInTheDocument()
    expect(document.querySelector('[data-slot="photo-collage"]')).toBeNull()
  })
})
