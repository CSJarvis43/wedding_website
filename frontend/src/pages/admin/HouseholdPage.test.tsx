import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderRoute } from '../../test/renderRoute'
import { stubFetch } from '../../test/stubFetch'

const me = () => Response.json({ email: 'admin@example.com' })
const LINK = 'https://example.com/h/fake-token-000000000011/address'

const household = {
  id: 7,
  display_name: 'Jane Doe & John Doe',
  plus_one_allowance: 1,
  guests: [
    {
      first_name: 'Jane',
      last_name: 'Doe',
      nickname: null,
      added_by_household: false,
    },
    {
      first_name: 'John',
      last_name: 'Doe',
      nickname: 'Johnny',
      added_by_household: true,
    },
  ],
  address: {
    line1: '123 Example St',
    line2: 'Apt 4',
    city: 'Anytown',
    state: 'NY',
    zip: '12345',
  },
  address_submitted_at: '2027-01-01T00:00:00Z',
  links: { address: LINK },
}

function stubHousehold(body: unknown = household, status = 200) {
  return stubFetch({
    '/api/admin/me': me,
    '/api/admin/households/7': () => Response.json(body, { status }),
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'clipboard')
})

describe('HouseholdPage', () => {
  it('shows the name, guests, plus-ones and address', async () => {
    stubHousehold()
    renderRoute('/admin/households/7')

    expect(
      await screen.findByRole('heading', { name: 'Jane Doe & John Doe' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Jane Doe')).toBeInTheDocument()
    const guests = within(screen.getByRole('region', { name: 'Guests' }))
    expect(guests.getAllByRole('listitem')[1]).toHaveTextContent('John Doe')
    expect(guests.getByText(/added by household/)).toBeInTheDocument()
    expect(screen.getByText(/Johnny/)).toBeInTheDocument()
    expect(screen.getByText(/Plus-ones allowed/)).toHaveTextContent('1')
    expect(screen.getByText('123 Example St')).toBeInTheDocument()
    expect(screen.getByText('Apt 4')).toBeInTheDocument()
    expect(screen.getByText('Anytown, NY 12345')).toBeInTheDocument()
    expect(screen.getByLabelText('Address link')).toHaveValue(LINK)
  })

  it('says "No address yet" without one', async () => {
    stubHousehold({ ...household, address: null, address_submitted_at: null })
    renderRoute('/admin/households/7')

    expect(await screen.findByText('No address yet')).toBeInTheDocument()
  })

  it('copies the exact link and announces it', async () => {
    stubHousehold()
    renderRoute('/admin/households/7')
    const user = userEvent.setup()
    const writeText = vi.spyOn(navigator.clipboard, 'writeText')

    await user.click(
      await screen.findByRole('button', { name: 'Copy address link' }),
    )

    expect(writeText).toHaveBeenCalledWith(LINK)
    expect(await screen.findByText('Copied')).toBeInTheDocument()
  })

  it('shows the fallback and selects the link when the clipboard rejects', async () => {
    stubHousehold()
    renderRoute('/admin/households/7')
    const user = userEvent.setup()
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(
      new Error('denied'),
    )

    await user.click(
      await screen.findByRole('button', { name: 'Copy address link' }),
    )

    expect(
      await screen.findByText("Couldn't copy. Select the link and copy it."),
    ).toBeInTheDocument()
    const input = screen.getByLabelText<HTMLInputElement>('Address link')
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(LINK.length)
    expect(screen.queryByText('Copied')).not.toBeInTheDocument()
  })

  it('shows the fallback when there is no clipboard', async () => {
    stubHousehold()
    renderRoute('/admin/households/7')
    const user = userEvent.setup()
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    })

    await user.click(
      await screen.findByRole('button', { name: 'Copy address link' }),
    )

    expect(
      await screen.findByText("Couldn't copy. Select the link and copy it."),
    ).toBeInTheDocument()
    const input = screen.getByLabelText<HTMLInputElement>('Address link')
    expect(input.selectionEnd).toBe(LINK.length)
  })

  it('says not found on a 404', async () => {
    stubHousehold({ detail: 'Household not found' }, 404)
    renderRoute('/admin/households/7')

    expect(await screen.findByText(/not found/i)).toBeInTheDocument()
  })

  it('goes to the login page on a 401', async () => {
    stubHousehold({ detail: 'Not logged in' }, 401)
    const router = renderRoute('/admin/households/7')

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )
  })

  it('says not found for a non-numeric id without fetching it', async () => {
    const fetchMock = stubFetch({ '/api/admin/me': me })
    renderRoute('/admin/households/abc')

    expect(await screen.findByText(/not found/i)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining('/households/'),
      expect.anything(),
    )
  })
})
