/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SectionHeading } from './SectionHeading'
import { SiteFooter } from './SiteFooter'
import { SiteHeader } from './SiteHeader'

const links = [
  { to: '/schedule', label: 'Schedule' },
  { to: '/travel', label: 'Travel' },
]

// The header asks who is signed in; nobody is (401), so it renders as it did before.
beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({ detail: 'Open your link' }, { status: 401 }),
    ),
  )
})
afterEach(() => vi.unstubAllGlobals())

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

function renderHeader() {
  return render(
    withClient(
      <MemoryRouter>
        <SiteHeader links={links} rsvpTo="/rsvp" />
      </MemoryRouter>,
    ),
  )
}

describe('SiteHeader', () => {
  it('has a Main nav with the links and an RSVP link', () => {
    renderHeader()

    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(within(nav).getByRole('link', { name: 'Schedule' })).toHaveAttribute(
      'href',
      '/schedule',
    )
    expect(within(nav).getByRole('link', { name: 'Travel' })).toHaveAttribute(
      'href',
      '/travel',
    )
    expect(within(nav).getByRole('link', { name: 'RSVP' })).toHaveAttribute(
      'href',
      '/rsvp',
    )
  })

  it('shows the placeholder monogram as a link home', () => {
    renderHeader()

    const home = screen.getByRole('link', { name: 'Charlie & Catie, home' })
    expect(home).toHaveAttribute('href', '/')
    expect(home).toHaveTextContent('Charlie & Catie')
  })

  it('labels the home link from the initials it shows', () => {
    render(
      withClient(
        <MemoryRouter>
          <SiteHeader links={links} rsvpTo="/rsvp" initials={['J', 'K']} />
        </MemoryRouter>,
      ),
    )

    const home = screen.getByRole('link', { name: 'J & K, home' })
    expect(home).toHaveTextContent('J & K')
  })

  it('puts the signature stripe directly under the header', () => {
    const { container } = renderHeader()

    const header = container.querySelector('header')
    const stripe = container.querySelector('[data-slot="signature-stripe"]')
    expect(header).not.toBeNull()
    expect(stripe).toHaveAttribute('aria-hidden', 'true')
    expect(header?.nextElementSibling).toBe(stripe)
  })
})

describe('signature stripe colors', () => {
  it('runs sage, lilac, marigold, terracotta, fig in the stylesheet', () => {
    // `pnpm test` runs from frontend/, locally and in CI.
    const css = readFileSync(resolve('src/index.css'), 'utf8')
    const start = css.indexOf('.signature-stripe')
    expect(start).toBeGreaterThanOrEqual(0) // the stripe class still exists
    const stripe = css.slice(start)
    const order = [
      ...stripe.matchAll(/var\(--color-([a-z-]+)\) [\d%]+ [\d%]+/g),
    ].map((m) => m[1])

    expect(order).toEqual(['sage', 'lilac', 'marigold', 'terracotta', 'fig'])
  })
})

describe('SiteFooter', () => {
  it('shows the date and place in a contentinfo landmark', () => {
    render(<SiteFooter date="11.20.2027" location="Berthoud, Colorado" />)

    const footer = screen.getByRole('contentinfo')
    expect(footer).toHaveTextContent('11.20.2027')
    expect(footer).toHaveTextContent('Berthoud, Colorado')
    expect(footer).toHaveTextContent('Charlie & Catie')
  })
})

describe('SectionHeading', () => {
  it('renders one heading at the requested level', () => {
    render(<SectionHeading level={2}>Getting there</SectionHeading>)

    expect(
      screen.getAllByRole('heading', { name: 'Getting there', level: 2 }),
    ).toHaveLength(1)
  })

  it('defaults to an h2 and adds a decorative rule', () => {
    const { container } = render(<SectionHeading>Schedule</SectionHeading>)

    expect(
      screen.getByRole('heading', { name: 'Schedule', level: 2 }),
    ).toBeInTheDocument()
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull()
  })
})
