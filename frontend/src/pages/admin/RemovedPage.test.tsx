import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderRoute } from '../../test/renderRoute'
import { stubFetch } from '../../test/stubFetch'

const LIST = '/api/admin/households/removed'
const me = () => Response.json({ email: 'admin@example.com' })

const roes = {
  id: 9,
  display_name: 'The Roe Family',
  guest_count: 2,
  removed_at: '2027-01-02T12:00:00Z',
}
const john = {
  id: 2,
  household_id: 7,
  household_name: 'The Doe Family',
  first_name: 'John',
  last_name: 'Doe',
  removed_at: '2027-01-03T12:00:00Z',
}

const noContent = () => new Response(null, { status: 204 })

afterEach(() => vi.unstubAllGlobals())

describe('RemovedPage', () => {
  it('is reached from the households list', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/households': () => Response.json([]),
      [LIST]: () => Response.json({ households: [], guests: [] }),
    })
    const user = userEvent.setup()
    renderRoute('/admin')

    await user.click(await screen.findByRole('link', { name: 'Removed' }))

    expect(
      await screen.findByText('Nothing has been removed.'),
    ).toBeInTheDocument()
  })

  it('lists removed households and guests', async () => {
    stubFetch({
      '/api/admin/me': me,
      [LIST]: () => Response.json({ households: [roes], guests: [john] }),
    })
    renderRoute('/admin/removed')

    const households = within(
      await screen.findByRole('region', { name: 'Households' }),
    )
    expect(households.getByRole('listitem')).toHaveTextContent(
      'The Roe Family2 guests · Removed January 2, 2027',
    )
    const guests = within(screen.getByRole('region', { name: 'Guests' }))
    expect(guests.getByRole('listitem')).toHaveTextContent(
      'John DoeThe Doe Family · Removed January 3, 2027',
    )
  })

  it.each([
    ['The Roe Family', '/api/admin/households/9/restore'],
    ['John Doe', '/api/admin/households/7/guests/2/restore'],
  ])('restores %s and says so', async (name, url) => {
    let body = { households: [roes], guests: [john] }
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      [LIST]: () => Response.json(body),
      [url]: () => {
        body = { households: [], guests: [] }
        return noContent()
      },
    })
    const user = userEvent.setup()
    renderRoute('/admin/removed')

    await user.click(
      await screen.findByRole('button', { name: `Restore ${name}` }),
    )

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(`Restored ${name}.`),
    )
    expect(screen.getByRole('status')).toHaveFocus()
    expect(screen.getByText('Nothing has been removed.')).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST'),
    ).toHaveLength(1)
  })

  it('shows why a restore was refused', async () => {
    stubFetch({
      '/api/admin/me': me,
      [LIST]: () => Response.json({ households: [roes], guests: [] }),
      '/api/admin/households/9/restore': () =>
        Response.json(
          { detail: 'Another household already has that name.' },
          { status: 409 },
        ),
    })
    const user = userEvent.setup()
    renderRoute('/admin/removed')

    await user.click(
      await screen.findByRole('button', { name: 'Restore The Roe Family' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Another household already has that name.',
    )
  })

  it('says a row is no longer there, and drops it', async () => {
    let body = { households: [roes], guests: [] as (typeof john)[] }
    stubFetch({
      '/api/admin/me': me,
      [LIST]: () => Response.json(body),
      '/api/admin/households/9/restore': () => {
        body = { households: [], guests: [] }
        return new Response(null, { status: 404 })
      },
    })
    const user = userEvent.setup()
    renderRoute('/admin/removed')

    await user.click(
      await screen.findByRole('button', { name: 'Restore The Roe Family' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'It may have been restored already.',
    )
    expect(
      await screen.findByText('Nothing has been removed.'),
    ).toBeInTheDocument()
  })

  it('says when the list fails to load', async () => {
    stubFetch({
      '/api/admin/me': me,
      [LIST]: () => new Response(null, { status: 500 }),
    })
    renderRoute('/admin/removed')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't load the removed list.",
    )
  })
})
