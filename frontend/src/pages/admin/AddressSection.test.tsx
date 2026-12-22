import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderRoute } from '../../test/renderRoute'
import { stubFetch } from '../../test/stubFetch'

const HOUSEHOLD = '/api/admin/households/7'
const ADDRESS_URL = '/api/admin/households/7/address'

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

const saved = () => new Response(null, { status: 204 })

// The household's API as it behaves around a save: the GET shows what `stored` holds, and
// `put` chooses the answer to the PUT. Set `get` to answer the GET in the fake's place.
function fakeHousehold(start = household(), put: () => unknown = saved) {
  const state = { stored: start, get: null as (() => unknown) | null }
  const fetchMock = stubFetch({
    '/api/admin/me': me,
    [HOUSEHOLD]: () =>
      (state.get?.() ?? Response.json(state.stored)) as Response,
    [ADDRESS_URL]: () => put() as Response,
  })
  const puts = () => fetchMock.mock.calls.filter(([url]) => url === ADDRESS_URL)
  return { state, puts }
}

// A response a test releases by hand.
function held() {
  let release: (response: Response) => void = () => {}
  const promise = new Promise<Response>((resolve) => (release = resolve))
  return { reply: () => promise, release }
}

const never = () => new Promise<Response>(() => {})

const saveButton = () =>
  screen.getByRole('button', { name: /^(Save address|Saving…)$/ })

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

  describe('saving', () => {
    it('sends the trimmed address once, and closes when the new one has arrived', async () => {
      const refetch = held()
      const { state, puts } = fakeHousehold()
      renderRoute('/admin/households/7')
      const actor = await openForm()
      await actor.clear(fields().line1)
      await actor.type(fields().line1, '  456 Example Ave ')
      await actor.clear(fields().city)
      await actor.type(fields().city, ' Otherville ')
      await actor.selectOptions(fields().state, 'CO')
      await actor.clear(fields().zip)
      await actor.type(fields().zip, ' 80513 ')
      state.get = refetch.reply

      await actor.click(saveButton())

      await waitFor(() => expect(puts()).toHaveLength(1))
      expect(puts()[0][1]).toEqual(expect.objectContaining({ method: 'PUT' }))
      expect(JSON.parse(puts()[0][1]?.body as string)).toEqual({
        line1: '456 Example Ave',
        line2: '',
        city: 'Otherville',
        state: 'CO',
        zip: '80513',
      })
      // Saved, but the page hasn't the new address yet: the form stays.
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
      expect(screen.queryByText('Address saved')).not.toBeInTheDocument()

      await act(async () =>
        refetch.release(
          Response.json(
            household({
              address: {
                line1: '456 Example Ave',
                line2: null,
                city: 'Otherville',
                state: 'CO',
                zip: '80513',
              },
            }),
          ),
        ),
      )

      expect(await screen.findByText('456 Example Ave')).toBeInTheDocument()
      expect(screen.getByText('Otherville, CO 80513')).toBeInTheDocument()
      expect(screen.queryByLabelText('City')).not.toBeInTheDocument()
      expect(within(section()).getByRole('status')).toHaveTextContent(
        'Address saved',
      )
      expect(
        screen.getByRole('button', { name: 'Replace address' }),
      ).toHaveFocus()
    })

    it('relabels the button after a first address', async () => {
      const { state } = fakeHousehold(noAddress(), () => {
        state.stored = household()
        return saved()
      })
      renderRoute('/admin/households/7')
      const actor = await openForm('Enter address')
      await actor.type(fields().line1, '123 Example St')
      await actor.type(fields().city, 'Anytown')
      await actor.selectOptions(fields().state, 'NY')
      await actor.type(fields().zip, '12345')

      await actor.click(saveButton())

      const open = await screen.findByRole('button', {
        name: 'Replace address',
      })
      expect(open).toHaveFocus()
      expect(screen.getByText('Anytown, NY 12345')).toBeInTheDocument()
      expect(screen.queryByText('No address yet')).not.toBeInTheDocument()
      expect(screen.getByText('Address saved')).toBeInTheDocument()
    })

    it('closes without a request when nothing changed', async () => {
      const { puts } = fakeHousehold()
      renderRoute('/admin/households/7')
      const actor = await openForm()
      // Spaces around a value don't count as a change.
      await actor.type(fields().city, ' ')

      await actor.click(saveButton())

      expect(screen.queryByLabelText('City')).not.toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Replace address' }),
      ).toHaveFocus()
      expect(puts()).toHaveLength(0)
      expect(screen.queryByText('Address saved')).not.toBeInTheDocument()
    })

    it('holds the form while saving, without dropping focus', async () => {
      const { puts } = fakeHousehold(household(), never)
      renderRoute('/admin/households/7')
      const actor = await openForm()
      await actor.type(fields().line2, 'Apt 4')

      await actor.click(saveButton())

      await waitFor(() =>
        expect(saveButton()).toHaveAttribute('aria-disabled', 'true'),
      )
      const button = saveButton()
      expect(button).toHaveTextContent('Saving…')
      // Faded by ui/button, but never natively disabled, which would drop focus.
      expect(button).toHaveAttribute('data-disabled')
      expect(button).not.toHaveAttribute('disabled')
      expect(button).toHaveFocus()
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()

      await actor.click(button)
      await actor.keyboard('{Enter}')

      for (const [name, field] of Object.entries(fields())) {
        expect(field).toHaveAttribute('aria-disabled', 'true')
        expect(field).not.toBeDisabled()
        if (name !== 'state') expect(field).toHaveAttribute('readonly')
      }
      await actor.type(fields().city, 'x')
      await actor.selectOptions(fields().state, 'CO')
      expect(fields().city).toHaveValue('Anytown')
      expect(fields().state).toHaveValue('NY')

      await actor.click(fields().zip)
      await actor.keyboard('{Enter}')

      expect(fields().zip).toHaveFocus()
      expect(puts()).toHaveLength(1)
    })

    it('sends one request for two submits before the page has redrawn', async () => {
      const { puts } = fakeHousehold(household(), never)
      renderRoute('/admin/households/7')
      const actor = await openForm()
      await actor.type(fields().line2, 'Apt 4')
      const button = saveButton()

      fireEvent.click(button)
      fireEvent.click(button)

      await waitFor(() =>
        expect(saveButton()).toHaveAttribute('aria-disabled', 'true'),
      )
      expect(puts()).toHaveLength(1)
    })
  })
})
