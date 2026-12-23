import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { collagePhotos } from '@/content/collagePhotos'
import { DESKTOP, REDUCED_MOTION } from '@/lib/mediaQueries'
import { stubMatchMedia } from '@/test/stubMatchMedia'

import { GuestLayout } from './GuestLayout'

function renderLayout(page: ReactNode = <p>Page content</p>) {
  const router = createMemoryRouter(
    [
      {
        element: <GuestLayout />,
        children: [{ path: '/', element: page }],
      },
    ],
    { initialEntries: ['/'] },
  )
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

function panes(container: HTMLElement) {
  return [...container.querySelectorAll('[data-slot="photo-collage"]')]
}

// The header asks who is signed in. By default nobody is (401).
function stubMe(response: () => Response) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response()),
  )
}

beforeEach(() => {
  collagePhotos.push({ src: '/photos/example.jpg' })
  stubMe(() => Response.json({ detail: 'Open your link' }, { status: 401 }))
})

afterEach(() => {
  collagePhotos.length = 0
  vi.unstubAllGlobals()
})

describe('GuestLayout signed-in row', () => {
  it('shows who is signed in on the layout, so every guest page has it', async () => {
    stubMatchMedia({ [DESKTOP]: true })
    stubMe(() =>
      Response.json({
        id: 1,
        display_name: 'The Doe Family',
        has_address: false,
      }),
    )
    renderLayout()

    expect(await screen.findByText(/Signed in as/)).toHaveTextContent(
      'The Doe Family',
    )
  })
})

describe('the guest nav', () => {
  it('links to the address form, then the registry, and nothing else yet', () => {
    stubMatchMedia()
    renderLayout()

    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Your address', '/address'],
      ['Registry', '/registry'],
    ])
  })
})

describe('GuestLayout on desktop', () => {
  it('puts the page in main between the header and the footer', () => {
    stubMatchMedia({ [DESKTOP]: true })
    renderLayout()

    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveTextContent('Page content')
    expect(screen.getByRole('contentinfo')).toBeInTheDocument()
  })

  it('shows a collage on each side, drifting in opposite directions', () => {
    stubMatchMedia({ [DESKTOP]: true })
    const { container } = renderLayout()

    expect(
      panes(container).map((p) => p.getAttribute('data-direction')),
    ).toEqual(['up', 'down'])
  })
})

describe('GuestLayout with no photos yet', () => {
  it('leaves out the panes and their toggle on desktop, and keeps the page', () => {
    collagePhotos.length = 0
    stubMatchMedia({ [DESKTOP]: true, [REDUCED_MOTION]: false })
    const { container } = renderLayout()

    expect(panes(container)).toHaveLength(0)
    expect(screen.queryByRole('button', { name: /photos/i })).toBeNull()
    expect(screen.getByRole('main')).toHaveTextContent('Page content')
  })
})

describe('pausing the photos', () => {
  it('pauses and resumes both panes from one toggle', async () => {
    stubMatchMedia({ [DESKTOP]: true, [REDUCED_MOTION]: false })
    const { container } = renderLayout()
    const user = userEvent.setup()

    const toggle = screen.getByRole('button', { name: 'Pause photos' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(panes(container).every((p) => !p.hasAttribute('data-paused'))).toBe(
      true,
    )

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(toggle).toHaveAccessibleName('Play photos')
    expect(panes(container).every((p) => p.hasAttribute('data-paused'))).toBe(
      true,
    )

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(panes(container).every((p) => !p.hasAttribute('data-paused'))).toBe(
      true,
    )
  })

  it('keeps the panes still, with no toggle, when the user prefers reduced motion', () => {
    stubMatchMedia({ [DESKTOP]: true, [REDUCED_MOTION]: true })
    const { container } = renderLayout()

    expect(screen.queryByRole('button', { name: /photos/i })).toBeNull()
    expect(panes(container)).toHaveLength(2)
    expect(panes(container).every((p) => p.hasAttribute('data-paused'))).toBe(
      true,
    )
  })
})

describe('GuestLayout on narrow screens', () => {
  it('drops the collage panes and keeps the page', () => {
    stubMatchMedia({ [DESKTOP]: false, [REDUCED_MOTION]: false })
    const { container } = renderLayout()

    expect(panes(container)).toHaveLength(0)
    expect(screen.queryByRole('button', { name: /photos/i })).toBeNull()
    expect(screen.getByRole('main')).toHaveTextContent('Page content')
  })
})

describe('crossing the desktop breakpoint', () => {
  it('keeps the page mounted, so its state survives a resize or rotation', async () => {
    const media = stubMatchMedia({ [DESKTOP]: true, [REDUCED_MOTION]: false })
    renderLayout(
      <label>
        Last name
        <input />
      </label>,
    )
    await userEvent.setup().type(screen.getByLabelText('Last name'), 'Doe')

    act(() => media.set(DESKTOP, false))
    expect(screen.getByLabelText('Last name')).toHaveValue('Doe')

    act(() => media.set(DESKTOP, true))
    expect(screen.getByLabelText('Last name')).toHaveValue('Doe')
  })
})
