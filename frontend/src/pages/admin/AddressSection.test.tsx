import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderRoute } from '../../test/renderRoute'
import { stubFetch } from '../../test/stubFetch'

const HOUSEHOLD = '/api/admin/households/7'

const me = () => Response.json({ email: 'admin@example.com' })

const ADDRESS = {
  line1: '123 Example St',
  line2: null as string | null,
  city: 'Anytown',
  state: 'NY',
  zip: '12345',
}

const household = (overrides: object = {}) => ({
  id: 7,
  display_name: 'Jane Doe',
  plus_one_allowance: 0,
  guests: [],
  address: ADDRESS,
  address_submitted_at: '2027-01-01T12:00:00Z',
  links: { address: 'https://example.com/h/fake-token-000000000011/address' },
  ...overrides,
})

const noAddress = () => household({ address: null, address_submitted_at: null })

afterEach(() => {
  vi.unstubAllGlobals()
})

const user = () => userEvent.setup()

const section = () => screen.getByRole('region', { name: 'Address' })

function fields() {
  return {
    line1: screen.getByLabelText('Street address'),
    line2: screen.getByLabelText(/Apartment, suite or unit/),
    city: screen.getByLabelText('City'),
    state: screen.getByLabelText('State'),
    zip: screen.getByLabelText('ZIP code'),
  }
}

// Opens the page and then its form, with the named button.
async function openForm(name = 'Replace address') {
  const actor = user()
  await actor.click(await screen.findByRole('button', { name }))
  return actor
}

describe('AddressSection', () => {
  describe('opening and cancelling', () => {
    it('offers "Enter address" without one, and opens an empty form on the street', async () => {
      stubFetch({
        '/api/admin/me': me,
        [HOUSEHOLD]: () => Response.json(noAddress()),
      })
      renderRoute('/admin/households/7')

      expect(
        await screen.findByRole('button', { name: 'Enter address' }),
      ).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Replace address' }),
      ).not.toBeInTheDocument()
      expect(screen.queryByLabelText('Street address')).not.toBeInTheDocument()

      await openForm('Enter address')

      const all = fields()
      expect(all.line1).toHaveFocus()
      for (const field of Object.values(all)) {
        expect(field).toHaveValue('')
        expect(field).toHaveAttribute('autocomplete', 'off')
      }
    })

    it('offers "Replace address" with one, and pre-fills the form', async () => {
      stubFetch({
        '/api/admin/me': me,
        [HOUSEHOLD]: () => Response.json(household()),
      })
      renderRoute('/admin/households/7')

      await openForm()

      const all = fields()
      expect(all.line1).toHaveFocus()
      expect(all.line1).toHaveValue('123 Example St')
      expect(all.line2).toHaveValue('')
      expect(all.city).toHaveValue('Anytown')
      expect(all.state).toHaveValue('NY')
      expect(all.zip).toHaveValue('12345')
      expect(
        screen.queryByRole('button', { name: 'Replace address' }),
      ).not.toBeInTheDocument()
    })

    it('closes on Cancel, sends nothing, and forgets what was typed', async () => {
      const fetchMock = stubFetch({
        '/api/admin/me': me,
        [HOUSEHOLD]: () => Response.json(household()),
      })
      renderRoute('/admin/households/7')
      const actor = await openForm()
      await actor.clear(fields().city)
      await actor.type(fields().city, 'Elsewhere')

      await actor.click(screen.getByRole('button', { name: 'Cancel' }))

      expect(screen.queryByLabelText('City')).not.toBeInTheDocument()
      const open = screen.getByRole('button', { name: 'Replace address' })
      expect(open).toHaveFocus()
      expect(
        fetchMock.mock.calls.filter(([, init]) => init?.method),
      ).toHaveLength(0)

      await actor.click(open)

      expect(fields().city).toHaveValue('Anytown')
    })

    it("doesn't carry an open form to another household", async () => {
      stubFetch({
        '/api/admin/me': me,
        [HOUSEHOLD]: () => Response.json(household()),
        '/api/admin/households/8': () =>
          Response.json(household({ id: 8, display_name: 'John Doe' })),
      })
      // 8 is visited first, so that it's cached and the section never unmounts for loading.
      const router = renderRoute('/admin/households/8')
      await screen.findByRole('heading', { name: 'John Doe' })
      await act(() => router.navigate('/admin/households/7'))
      await openForm()

      await act(() => router.navigate('/admin/households/8'))

      expect(
        screen.getByRole('heading', { name: 'John Doe' }),
      ).toBeInTheDocument()
      expect(screen.queryByLabelText('Street address')).not.toBeInTheDocument()
      expect(
        within(section()).getByRole('button', { name: 'Replace address' }),
      ).toBeInTheDocument()
    })
  })
})
