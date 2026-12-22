import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderRoute } from '../../test/renderRoute'
import { stubFetch } from '../../test/stubFetch'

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

    expect(screen.getByRole('button', { name: 'Logging in…' })).toBeDisabled()
    finish(Response.json({ detail: 'x' }, { status: 401 }))
    expect(await screen.findByRole('button', { name: 'Log in' })).toBeEnabled()
  })
})
