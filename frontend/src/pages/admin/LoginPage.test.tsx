import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderRoute } from '../../test/renderRoute'
import { stubFetch } from '../../test/stubFetch'
import { stubMatchMedia } from '../../test/stubMatchMedia'

const households = () => Response.json([])
const me = () => Response.json({ email: 'admin@example.com' })

async function submit(email = 'admin@example.com', password = 'correct horse') {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Email'), email)
  await user.type(screen.getByLabelText('Password'), password)
  await user.click(screen.getByRole('button', { name: 'Log in' }))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('LoginPage', () => {
  it('has no admin navigation', () => {
    stubFetch({})
    renderRoute('/admin/login')

    expect(screen.queryByRole('navigation', { name: 'Admin' })).toBeNull()
  })

  it('posts the email and password and goes to /admin on success', async () => {
    const fetchMock = stubFetch({
      '/api/admin/login': () => new Response(null, { status: 204 }),
      '/api/admin/me': me,
      '/api/admin/households': households,
    })
    const router = renderRoute('/admin/login')

    await submit()

    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'))
    const [, init] = fetchMock.mock.calls.find(
      ([url]) => url === '/api/admin/login',
    )!
    expect(JSON.parse(init?.body as string)).toEqual({
      email: 'admin@example.com',
      password: 'correct horse',
    })
  })

  it('lands on /admin after being sent to login from it', async () => {
    let loggedIn = false
    stubFetch({
      '/api/admin/me': () =>
        loggedIn ? me() : Response.json({ detail: 'x' }, { status: 401 }),
      '/api/admin/households': households,
      '/api/admin/login': () => {
        loggedIn = true
        return new Response(null, { status: 204 })
      },
    })
    const router = renderRoute('/admin')
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )

    await submit()

    expect(
      await screen.findByRole('heading', { name: 'Households' }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/admin')
  })

  it('shows an error on wrong credentials and stays on the page', async () => {
    stubFetch({
      '/api/admin/login': () =>
        Response.json({ detail: 'Invalid email or password' }, { status: 401 }),
    })
    const router = renderRoute('/admin/login')

    await submit()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Invalid email or password.')
    // Both fields point at the message, so it is read again on returning to them.
    expect(alert).toHaveAttribute('id', 'login-error')
    for (const label of ['Email', 'Password']) {
      expect(screen.getByLabelText(label)).toHaveAccessibleDescription(
        'Invalid email or password.',
      )
    }
    expect(router.state.location.pathname).toBe('/admin/login')
  })

  it('says to wait when rate-limited', async () => {
    stubFetch({
      '/api/admin/login': () =>
        Response.json({ detail: 'Too many' }, { status: 429 }),
    })
    renderRoute('/admin/login')

    await submit()

    expect(
      await screen.findByText(
        'Too many failed attempts. Try again in 15 minutes.',
      ),
    ).toBeInTheDocument()
  })

  it('disables the button while the login is in flight', async () => {
    let finish: (response: Response) => void = () => {}
    stubFetch({
      '/api/admin/login': () =>
        new Promise<Response>((resolve) => {
          finish = resolve
        }),
    })
    renderRoute('/admin/login')

    await submit()

    expect(screen.getByRole('button', { name: 'Logging in…' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    finish(Response.json({ detail: 'x' }, { status: 401 }))
    expect(await screen.findByRole('button', { name: 'Log in' })).toBeEnabled()
  })
})

describe('household data after an admin logs in', () => {
  it('forgets the claims, so they never show on the registry', async () => {
    let admin = false
    const never = () => new Promise<Response>(() => {})
    stubFetch({
      '/api/household/me': () =>
        admin
          ? never()
          : Response.json({
              display_name: 'The Doe Family',
              has_address: false,
            }),
      '/api/household/registry/claims': () =>
        admin
          ? never()
          : Response.json({
              claims: [{ id: 1, item_id: 1, quantity: 1, created_at: 'x' }],
              hidden_for_admin: false,
            }),
      '/api/registry/items?offset=0&limit=10': () =>
        Response.json({
          items: [
            {
              id: 1,
              name: 'Gift 1',
              note: null,
              price_cents: null,
              store_url: 'https://store.example.com/gift',
              image_url: null,
              desired: 1,
              claimed: 1,
            },
          ],
          next_offset: null,
        }),
      '/api/admin/login': () => {
        admin = true
        return new Response(null, { status: 204 })
      },
      '/api/admin/me': me,
      '/api/admin/households': households,
    })
    stubMatchMedia()
    const router = renderRoute('/registry')
    expect(await screen.findByText('Yours (1)')).toBeInTheDocument()

    await act(() => router.navigate('/admin/login'))
    await submit()
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'))
    await act(() => router.navigate('/registry'))

    // The list is still cached, so the card is there at once.
    expect(await screen.findByText('Gift 1')).toBeInTheDocument()
    expect(screen.queryByText('Yours (1)')).not.toBeInTheDocument()
    expect(screen.queryByText(/The Doe Family/)).not.toBeInTheDocument()
  })
})
