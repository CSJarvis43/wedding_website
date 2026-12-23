import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { historyPage } from '../../test/history'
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
      id: 1,
      first_name: 'Jane',
      last_name: 'Doe',
      nickname: null,
      added_by_household: false,
      email: 'jane@example.com',
      phone: '+12025550100',
    },
    {
      id: 2,
      first_name: 'John',
      last_name: 'Doe',
      nickname: 'Johnny',
      added_by_household: true,
      email: null,
      phone: null,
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
    '/api/admin/households/7/history': () => historyPage(),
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

  describe('contact details', () => {
    const guest = (overrides: object) => ({
      ...household.guests[1],
      first_name: 'Sam',
      last_name: 'Sample',
      nickname: null,
      added_by_household: false,
      ...overrides,
    })

    async function rowFor(name: string) {
      const guests = within(
        await screen.findByRole('region', { name: 'Guests' }),
      )
      const item = guests
        .getAllByRole('listitem')
        .find((li) => li.textContent?.includes(name))
      if (!item) throw new Error(`no row for ${name}`)
      return within(item)
    }

    it("links a guest's email and phone", async () => {
      stubHousehold()
      renderRoute('/admin/households/7')

      const row = await rowFor('Jane Doe')
      expect(
        row.getByRole('link', { name: 'jane@example.com' }),
      ).toHaveAttribute('href', 'mailto:jane%40example.com')
      expect(row.getByRole('link', { name: '(202) 555-0100' })).toHaveAttribute(
        'href',
        'tel:+12025550100',
      )
    })

    it('encodes the email so it cannot add mailto parameters', async () => {
      stubHousehold({
        ...household,
        guests: [guest({ email: 'a?cc=x@example.com', phone: null })],
      })
      renderRoute('/admin/households/7')

      const row = await rowFor('Sam Sample')
      const href = row
        .getByRole('link', { name: 'a?cc=x@example.com' })
        .getAttribute('href')
      expect(href).toBe('mailto:a%3Fcc%3Dx%40example.com')
      expect(href?.slice('mailto:'.length)).not.toContain('?')
    })

    it('shows nothing for a guest with neither', async () => {
      stubHousehold()
      renderRoute('/admin/households/7')

      const row = await rowFor('John Doe')
      expect(row.queryByRole('link')).not.toBeInTheDocument()
      expect(row.queryByText(/no email|no phone|—/i)).not.toBeInTheDocument()
    })

    it('shows only the one that is set', async () => {
      stubHousehold({
        ...household,
        guests: [
          guest({ first_name: 'Pat', email: null, phone: '+442079460958' }),
          guest({ first_name: 'Eli', email: 'eli@example.com', phone: null }),
        ],
      })
      renderRoute('/admin/households/7')

      const pat = await rowFor('Pat Sample')
      expect(pat.getByRole('link', { name: '+442079460958' })).toHaveAttribute(
        'href',
        'tel:+442079460958',
      )
      expect(pat.queryByRole('link', { name: /@/ })).not.toBeInTheDocument()
      const eli = await rowFor('Eli Sample')
      expect(
        eli.getByRole('link', { name: 'eli@example.com' }),
      ).toBeInTheDocument()
      expect(eli.queryByRole('link', { name: /\d{3}/ })).not.toBeInTheDocument()
    })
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

  it('says so, with an icon, when the household fails to load', async () => {
    stubHousehold({ detail: 'x' }, 500)
    renderRoute('/admin/households/7')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("Couldn't load this household. Try again.")
    expect(alert.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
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

  describe('maybe guests', () => {
    const show = async (maybes: boolean[]) => {
      stubFetch({
        '/api/admin/me': () => Response.json({ email: 'admin@example.com' }),
        '/api/admin/households/7': () =>
          Response.json({
            ...household,
            guests: maybes.map((maybe, i) => ({
              ...household.guests[0],
              id: i + 1,
              first_name: `Guest${i + 1}`,
              maybe,
            })),
          }),
      })
      renderRoute('/admin/households/7')
      return within(await screen.findByRole('region', { name: 'Guests' }))
    }
    const DEAD_LINK = /this link doesn't work/

    it('labels them, and keeps the link of a mixed household', async () => {
      const guests = await show([false, true])

      const [invited, maybe] = guests.getAllByRole('listitem')
      expect(invited).not.toHaveTextContent('maybe')
      expect(maybe).toHaveTextContent('maybe, not invited yet')
      expect(screen.queryByText(DEAD_LINK)).toBeNull()
    })

    it("says an all-maybe household's link doesn't work yet", async () => {
      await show([true, true])

      expect(screen.getByText(DEAD_LINK)).toBeInTheDocument()
    })
  })
})
