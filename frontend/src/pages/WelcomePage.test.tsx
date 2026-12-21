import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderRoute } from '@/test/renderRoute'
import { stubFetch } from '@/test/stubFetch'
import { stubMatchMedia } from '@/test/stubMatchMedia'

const ME = '/api/household/me'

beforeEach(() => {
  stubMatchMedia()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('WelcomePage', () => {
  it('greets the household by its display name', async () => {
    stubFetch({ [ME]: () => Response.json({ display_name: 'The Doe Family' }) })
    renderRoute('/welcome')

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Welcome, The Doe Family',
      }),
    ).toBeInTheDocument()
  })

  it('links to the address form', async () => {
    stubFetch({ [ME]: () => Response.json({ display_name: 'The Doe Family' }) })
    renderRoute('/welcome')

    expect(
      await screen.findByRole('link', { name: 'Send us your address' }),
    ).toHaveAttribute('href', '/address')
  })

  it('asks for the personal link on a 401, showing no household data', async () => {
    stubFetch({
      [ME]: () => Response.json({ detail: 'Open your link' }, { status: 401 }),
    })
    renderRoute('/welcome')

    expect(
      await screen.findByText(
        'Open the personal link we sent you to continue.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Welcome,/)).not.toBeInTheDocument()
  })

  it('offers a retry on a server error, not the 401 message', async () => {
    let calls = 0
    stubFetch({
      [ME]: () =>
        ++calls === 1
          ? new Response(null, { status: 500 })
          : Response.json({ display_name: 'The Doe Family' }),
    })
    renderRoute('/welcome')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't load your invitation. Try again.",
    )
    expect(
      screen.queryByText('Open the personal link we sent you to continue.'),
    ).not.toBeInTheDocument()

    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Try again' }))

    expect(
      await screen.findByRole('heading', { name: 'Welcome, The Doe Family' }),
    ).toBeInTheDocument()
  })
})
