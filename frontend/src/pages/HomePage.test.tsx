import { screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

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
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('HomePage', () => {
  it('says who is getting married, when and where', () => {
    stubMatchMedia()
    renderHome()

    const main = within(screen.getByRole('main'))
    expect(
      main.getByRole('heading', {
        level: 1,
        name: 'Charlie & Catie are getting married',
      }),
    ).toBeInTheDocument()
    expect(main.getByText('Saturday · 11.20.2027')).toBeInTheDocument()
    expect(
      main.getByRole('link', {
        name: '619 E County Rd 8, Berthoud, CO 80513',
      }),
    ).toHaveAttribute(
      'href',
      'https://www.google.com/maps/search/?api=1&query=619+E+County+Rd+8,+Berthoud,+CO+80513',
    )
  })

  it('leads to the address form, then the registry', () => {
    stubMatchMedia()
    renderHome()

    const main = within(screen.getByRole('main'))
    expect(
      main.getAllByRole('heading', { level: 2 }).map((h) => h.textContent),
    ).toEqual(['Your address', 'Our registry'])
    expect(
      main
        .getAllByRole('link')
        .slice(1)
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Add your address', '/address'],
      ['See the registry', '/registry'],
    ])
  })

  it('says the rest is coming', () => {
    stubMatchMedia()
    renderHome()

    expect(
      screen.getByText(
        'The schedule, travel tips and RSVP will be here closer to the day.',
      ),
    ).toBeInTheDocument()
  })
})
