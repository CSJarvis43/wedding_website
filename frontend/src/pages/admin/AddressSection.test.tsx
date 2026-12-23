import { focusManager } from '@tanstack/react-query'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { historyEntry, historyPage } from '../../test/history'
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
  focusManager.setFocused(undefined)
  vi.unstubAllGlobals()
})

// What the query client does when the admin comes back to the tab: it reads the page again.
async function comeBack() {
  await act(async () => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
  })
}

const saved = () => new Response(null, { status: 204 })

// The household's API as it behaves around a save: the GET shows what `stored` holds, and
// `put` chooses the answer to the PUT. Set `get` to answer the GET in the fake's place.
function fakeHousehold(start = household(), put: () => unknown = saved) {
  const state = {
    stored: start,
    get: null as (() => unknown) | null,
    // Set to answer the history in the fake's place.
    history: null as (() => unknown) | null,
  }
  const fetchMock = stubFetch({
    '/api/admin/me': me,
    '/api/admin/households': () => Response.json([]),
    '/api/admin/households/8': () =>
      Response.json(household({ id: 8, display_name: 'John Doe' })),
    [HOUSEHOLD]: () =>
      (state.get?.() ?? Response.json(state.stored)) as Response,
    [ADDRESS_URL]: () => put() as Response,
    [`${HOUSEHOLD}/history`]: () =>
      (state.history?.() ?? historyPage()) as Response,
    '/api/admin/households/8/history': () => historyPage(),
  })
  const puts = () => fetchMock.mock.calls.filter(([url]) => url === ADDRESS_URL)
  const gets = () =>
    fetchMock.mock.calls.filter(([url]) => url === HOUSEHOLD).length
  return { state, puts, gets }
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
  // Guests aren't the only ones who set an address: admins and the Postable import do too.
  it("dates the address as updated, not as the guest's submission", async () => {
    stubFetch({
      '/api/admin/me': me,
      [HOUSEHOLD]: () =>
        Response.json(
          household({ address_submitted_at: '2027-01-15T12:00:00Z' }),
        ),
    })
    renderRoute('/admin/households/7')

    expect(
      await screen.findByText('Updated January 15, 2027'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Submitted/)).not.toBeInTheDocument()
  })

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
    it('sends the trimmed address, and closes without waiting to read it back', async () => {
      const { state, puts, gets } = fakeHousehold()
      renderRoute('/admin/households/7')
      const actor = await openForm()
      await actor.clear(fields().line1)
      await actor.type(fields().line1, '  456 Example Ave ')
      await actor.clear(fields().city)
      await actor.type(fields().city, ' Otherville ')
      await actor.selectOptions(fields().state, 'CO')
      await actor.clear(fields().zip)
      await actor.type(fields().zip, ' 80513 ')
      // Never answers, like a read that is retrying or waiting to come online.
      state.get = never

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
      expect(await screen.findByText('Address saved')).toBeInTheDocument()
      expect(screen.getByText('456 Example Ave')).toBeInTheDocument()
      expect(gets()).toBe(2)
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

    it('closes an untouched form without a request', async () => {
      const { puts } = fakeHousehold()
      renderRoute('/admin/households/7')
      const actor = await openForm()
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

      // One `act`, so nothing redraws between the two and the button can't yet be held.
      act(() => {
        button.click()
        button.click()
      })

      await waitFor(() =>
        expect(saveButton()).toHaveAttribute('aria-disabled', 'true'),
      )
      expect(puts()).toHaveLength(1)
    })
  })

  describe('errors', () => {
    it('shows inline errors linked to their fields, sends nothing, and focuses the first', async () => {
      const { puts } = fakeHousehold(noAddress())
      renderRoute('/admin/households/7')
      const actor = await openForm('Enter address')

      await actor.click(saveButton())

      const all = fields()
      expect(all.line1).toHaveAccessibleDescription(
        'Enter your street address.',
      )
      expect(all.line1).toHaveAttribute('aria-invalid', 'true')
      expect(all.line1).toHaveFocus()
      expect(all.city).toHaveAccessibleDescription('Enter your city.')
      expect(all.state).toHaveAccessibleDescription('Choose your state.')
      expect(all.zip).toHaveAccessibleDescription(
        'Enter a ZIP like 80513 or 80513-1234.',
      )
      expect(puts()).toHaveLength(0)

      // Typing in a field clears its error, and only its own.
      await actor.type(all.line1, '1')

      expect(all.line1).not.toHaveAttribute('aria-invalid')
      expect(all.city).toHaveAttribute('aria-invalid', 'true')
    })

    it("shows the server's rejection under its field, and focuses it", async () => {
      fakeHousehold(household(), () =>
        Response.json(
          { detail: [{ loc: ['body', 'zip'], type: 'value_error' }] },
          { status: 422 },
        ),
      )
      renderRoute('/admin/households/7')
      const actor = await openForm()
      await actor.type(fields().line2, 'Apt 4')

      await actor.click(saveButton())

      await waitFor(() => expect(fields().zip).toHaveFocus())
      expect(fields().zip).toHaveAccessibleDescription(
        'Enter a ZIP like 80513 or 80513-1234.',
      )
      expect(fields().line2).toHaveValue('Apt 4')
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(saveButton()).toHaveAttribute('aria-disabled', 'false')
    })

    const GENERAL = "Couldn't save the address. Try again."
    const failures = [
      ['a server error', () => new Response(null, { status: 500 }), GENERAL],
      [
        'a network failure',
        () => Promise.reject(new TypeError('Failed to fetch')),
        GENERAL,
      ],
      [
        'a 422 that names no field of the form',
        () => Response.json({ detail: [] }, { status: 422 }),
        GENERAL,
      ],
      [
        'a removed household',
        () => new Response(null, { status: 404 }),
        'That household is no longer on the list.',
      ],
    ] as const

    it.each(failures)(
      'says so after %s, keeping what was typed and the focus',
      async (_name, fail, message) => {
        const { puts } = fakeHousehold(household(), fail)
        renderRoute('/admin/households/7')
        const actor = await openForm()
        await actor.type(fields().line2, 'Apt 4')

        await actor.click(saveButton())

        expect(await screen.findByRole('alert')).toHaveTextContent(message)
        expect(fields().line2).toHaveValue('Apt 4')
        expect(fields().line2).not.toHaveAttribute('readonly')
        expect(saveButton()).toHaveTextContent('Save address')
        expect(saveButton()).toHaveFocus()
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()

        // Submitted with Enter, focus stays in the field. A retry sends again.
        await actor.click(fields().city)
        await actor.keyboard('{Enter}')

        await waitFor(() => expect(puts()).toHaveLength(2))
        expect(await screen.findByRole('alert')).toHaveTextContent(message)
        expect(fields().city).toHaveFocus()
      },
    )

    it('drops the old failure when the next submit is stopped in the browser', async () => {
      fakeHousehold(household(), () => new Response(null, { status: 500 }))
      renderRoute('/admin/households/7')
      const actor = await openForm()
      await actor.type(fields().line2, 'Apt 4')
      await actor.click(saveButton())
      await screen.findByRole('alert')

      await actor.clear(fields().city)
      await actor.click(saveButton())

      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(fields().city).toHaveFocus()
    })

    it('goes to the login page on a 401', async () => {
      fakeHousehold(household(), () =>
        Response.json({ detail: 'Not logged in' }, { status: 401 }),
      )
      const router = renderRoute('/admin/households/7')
      const actor = await openForm()
      await actor.type(fields().line2, 'Apt 4')

      await actor.click(saveButton())

      await waitFor(() =>
        expect(router.state.location.pathname).toBe('/admin/login'),
      )
    })
  })

  // The page can be wrong about what is stored: a read or an answer gets lost.
  describe('when the page and the server may disagree', () => {
    const failedRead = () => new Response(null, { status: 500 })
    const today = () =>
      new Date().toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })

    async function changeStreet(actor: ReturnType<typeof user>) {
      await actor.clear(fields().line1)
      await actor.type(fields().line1, '456 Example Ave')
    }

    it.each([
      ['over an old one', household(), 'Replace address'],
      ['as the first', noAddress(), 'Enter address'],
    ])(
      'shows a saved address %s, even if reading it back fails',
      async (_name, start, open) => {
        const { state } = fakeHousehold(start)
        renderRoute('/admin/households/7')
        const actor = await openForm(open)
        await changeStreet(actor)
        await actor.clear(fields().city)
        await actor.type(fields().city, 'Otherville')
        await actor.selectOptions(fields().state, 'CO')
        await actor.clear(fields().zip)
        await actor.type(fields().zip, '80513')
        state.get = failedRead

        await actor.click(saveButton())

        expect(await screen.findByText('Address saved')).toBeInTheDocument()
        expect(screen.getByText('456 Example Ave')).toBeInTheDocument()
        expect(screen.getByText('Otherville, CO 80513')).toBeInTheDocument()
        expect(screen.getByText(`Updated ${today()}`)).toBeInTheDocument()

        await openForm()

        expect(fields().line1).toHaveValue('456 Example Ave')
        expect(fields().line2).toHaveValue('')
        expect(fields().city).toHaveValue('Otherville')
      },
    )

    it("doesn't let a read begun before the save put the old address back", async () => {
      const early = held()
      const answer = held()
      let read = () => Promise.resolve(Response.json(household()))
      let reads = 0
      stubFetch({
        '/api/admin/me': me,
        [HOUSEHOLD]: () => {
          reads += 1
          return read()
        },
        [ADDRESS_URL]: answer.reply,
        '/api/admin/households/8': () =>
          Response.json(household({ id: 8, display_name: 'John Doe' })),
      })
      const router = renderRoute('/admin/households/7')
      const actor = await openForm()
      await changeStreet(actor)
      read = early.reply
      await comeBack()
      expect(reads).toBe(2)
      await actor.click(saveButton())
      // Away from the page, so nothing reads the household again when the save lands.
      await act(() => router.navigate('/admin/households/8'))

      await act(async () => answer.release(saved()))
      await act(async () => early.release(Response.json(household())))
      // Nothing else answers, so the page shows what's cached.
      read = never
      await act(() => router.navigate('/admin/households/7'))

      expect(screen.getByText('456 Example Ave')).toBeInTheDocument()
    })

    it('sends the old values again after a save that may have been stored', async () => {
      const { puts } = fakeHousehold(household(), failedRead)
      renderRoute('/admin/households/7')
      const actor = await openForm()
      await changeStreet(actor)
      await actor.click(saveButton())
      await screen.findByRole('alert')

      await actor.clear(fields().line1)
      await actor.type(fields().line1, ADDRESS.line1)
      await actor.click(saveButton())

      await waitFor(() => expect(puts()).toHaveLength(2))
      expect(screen.getByLabelText('Street address')).toBeInTheDocument()
    })

    const moved = () =>
      household({ address: { ...ADDRESS, line1: '789 Example Rd' } })

    it('never refills an edited form, and then the last save wins', async () => {
      const { state, puts } = fakeHousehold()
      renderRoute('/admin/households/7')
      const actor = await openForm()
      await actor.type(fields().line2, 'Apt 4')
      state.stored = moved()

      await comeBack()

      await screen.findByText('789 Example Rd')
      expect(fields().line1).toHaveValue(ADDRESS.line1)
      expect(fields().line2).toHaveValue('Apt 4')
      expect(fields().line2).toHaveFocus()

      // Back to what the form opened with, which is no longer what's stored.
      await actor.clear(fields().line2)
      await actor.click(saveButton())

      await waitFor(() => expect(puts()).toHaveLength(1))
      expect(JSON.parse(puts()[0][1]?.body as string)).toMatchObject({
        line1: ADDRESS.line1,
      })
    })

    // Back on a household seen before, the page shows its cached answer while reading again.
    async function returnBeforeTheRead() {
      const answer = held()
      let read = () => Promise.resolve(Response.json(household()))
      const fetchMock = stubFetch({
        '/api/admin/me': me,
        [HOUSEHOLD]: () => read(),
        [ADDRESS_URL]: saved,
        '/api/admin/households/8': () =>
          Response.json(household({ id: 8, display_name: 'John Doe' })),
      })
      const router = renderRoute('/admin/households/7')
      await screen.findByText(ADDRESS.line1)
      await act(() => router.navigate('/admin/households/8'))
      await screen.findByRole('heading', { name: 'John Doe' })
      read = answer.reply
      await act(() => router.navigate('/admin/households/7'))
      const actor = await openForm()
      const arrive = () =>
        act(async () => answer.release(Response.json(moved())))
      return { actor, arrive, fetchMock }
    }

    it('refills an untouched form when a newer address arrives', async () => {
      const { actor, arrive } = await returnBeforeTheRead()
      expect(fields().line1).toHaveValue(ADDRESS.line1)
      await actor.click(fields().city)

      await arrive()

      await waitFor(() => expect(fields().line1).toHaveValue('789 Example Rd'))
      expect(fields().city).toHaveFocus()
    })

    it('sends nothing for an untouched form saved before the read lands', async () => {
      const { actor, fetchMock } = await returnBeforeTheRead()

      await actor.click(saveButton())

      expect(screen.queryByLabelText('City')).not.toBeInTheDocument()
      expect(
        fetchMock.mock.calls.filter(([, init]) => init?.method),
      ).toHaveLength(0)
    })

    it('sends an edit that was undone before the read lands', async () => {
      const { actor, fetchMock } = await returnBeforeTheRead()
      // The page still shows the cached address, and the server may hold another.
      await actor.type(fields().line2, 'x')
      await actor.clear(fields().line2)

      await actor.click(saveButton())

      await waitFor(() =>
        expect(
          fetchMock.mock.calls.filter(([url]) => url === ADDRESS_URL),
        ).toHaveLength(1),
      )
    })

    it('fills an untouched form with an address that arrives where there was none', async () => {
      const { state, puts } = fakeHousehold(noAddress())
      renderRoute('/admin/households/7')
      const actor = await openForm('Enter address')
      state.stored = household()

      await comeBack()

      await waitFor(() => expect(fields().line1).toHaveValue(ADDRESS.line1))
      expect(fields().state).toHaveValue('NY')
      expect(fields().line1).toHaveFocus()

      await actor.click(saveButton())

      expect(screen.queryByLabelText('City')).not.toBeInTheDocument()
      expect(puts()).toHaveLength(0)
    })

    it('never refills a form after a save was tried', async () => {
      const { state } = fakeHousehold(noAddress())
      renderRoute('/admin/households/7')
      const actor = await openForm('Enter address')
      await actor.click(saveButton())
      state.stored = household()

      await comeBack()

      await screen.findByText(ADDRESS.line1)
      expect(fields().line1).toHaveValue('')
      expect(fields().line1).toHaveAttribute('aria-invalid', 'true')
    })

    it('still sends the old values after closing on a save that may have been stored', async () => {
      const { state, puts } = fakeHousehold(household(), () => {
        // Stored or not, the answer is lost, and so is every read after it.
        state.get = failedRead
        return failedRead()
      })
      renderRoute('/admin/households/7')
      const actor = await openForm()
      await changeStreet(actor)
      await actor.click(saveButton())
      await screen.findByText("Couldn't load this household. Try again.")
      await actor.click(screen.getByRole('button', { name: 'Cancel' }))
      await openForm()

      await actor.click(saveButton())

      await waitFor(() => expect(puts()).toHaveLength(2))
    })

    it.each([
      ['a server error', () => new Response(null, { status: 500 })],
      [
        'a network failure',
        () => Promise.reject(new TypeError('Failed to fetch')),
      ],
    ])(
      'reads the page again after %s, leaving the form as it was',
      async (_name, fail) => {
        const { state, gets } = fakeHousehold(household(), () => {
          // Stored, but the answer is lost.
          state.stored = household({
            address: { ...ADDRESS, line1: '456 Example Ave' },
          })
          return fail()
        })
        renderRoute('/admin/households/7')
        const actor = await openForm()
        await changeStreet(actor)
        await actor.type(fields().line2, 'Apt 4')

        await actor.click(saveButton())

        expect(await screen.findByText('456 Example Ave')).toBeInTheDocument()
        expect(gets()).toBe(2)
        expect(screen.getByRole('alert')).toHaveTextContent(
          "Couldn't save the address. Try again.",
        )
        expect(fields().line1).toHaveValue('456 Example Ave')
        expect(fields().line2).toHaveValue('Apt 4')
        expect(saveButton()).toHaveFocus()
      },
    )

    it('keeps the form, under "not found", when the household has gone', async () => {
      const { state } = fakeHousehold(household(), () => {
        state.get = () => new Response(null, { status: 404 })
        return new Response(null, { status: 404 })
      })
      renderRoute('/admin/households/7')
      const actor = await openForm()
      await actor.type(fields().line2, 'Apt 4')

      await actor.click(saveButton())

      expect(
        await screen.findByText('Household not found.'),
      ).toBeInTheDocument()
      expect(screen.getByRole('alert')).toHaveTextContent(
        'That household is no longer on the list.',
      )
      expect(fields().line2).toHaveValue('Apt 4')
      expect(saveButton()).toHaveFocus()
    })

    it.each([
      [422, [{ loc: ['body', 'zip'], type: 'value_error' }]],
      [401, 'Not logged in'],
    ])(
      "doesn't read the page again after a %i, which saved nothing",
      async (status, detail) => {
        const { gets } = fakeHousehold(household(), () =>
          Response.json({ detail }, { status }),
        )
        renderRoute('/admin/households/7')
        const actor = await openForm()
        await actor.type(fields().line2, 'Apt 4')

        await actor.click(saveButton())
        await new Promise((resolve) => setTimeout(resolve, 50))

        expect(gets()).toBe(1)
      },
    )
  })

  describe('leaving during a save', () => {
    const NOTE = "Saving the address. You'll leave this page when it's done."
    const failed = () => new Response(null, { status: 500 })
    const unauthorized = () =>
      Response.json({ detail: 'Not logged in' }, { status: 401 })

    const backLink = () =>
      within(screen.getByRole('main')).getByRole('link', {
        name: 'Households',
      })
    const leaveButton = () =>
      screen.getByRole('button', { name: 'Leave without waiting' })

    // Opens household 7 (after `from`, if given), and sends an edit whose answer is held.
    async function startSave(from?: string) {
      const answer = held()
      const server = fakeHousehold(household(), answer.reply)
      const router = renderRoute(from ?? '/admin/households/7')
      if (from) {
        await screen.findByRole('button', { name: 'Replace address' })
        await act(() => router.navigate('/admin/households/7'))
      }
      const actor = await openForm()
      await actor.type(fields().line2, 'Apt 4')
      await actor.click(saveButton())
      await waitFor(() => expect(server.puts()).toHaveLength(1))
      const answerWith = (response: Response) =>
        act(async () => answer.release(response))
      const path = () => router.state.location.pathname
      // The answer arrives right after `first`, with nothing redrawn in between. The router
      // publishes its blocker in a transition, so the save's redraw comes first and sees the
      // old one.
      const answerJustAfter = (first: () => void, response: Response) =>
        act(async () => {
          first()
          answer.release(response)
          await new Promise((resolve) => setTimeout(resolve, 20))
        })
      return { ...server, actor, router, answerWith, answerJustAfter, path }
    }

    // jsdom has no scrolling.
    const scrollIntoView = vi.fn()
    beforeEach(() => {
      scrollIntoView.mockReset()
      Element.prototype.scrollIntoView = scrollIntoView
    })
    afterEach(() => {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    })

    it('follows a link clicked just before the save lands', async () => {
      const { answerJustAfter, path } = await startSave()

      await answerJustAfter(() => backLink().click(), saved())

      await waitFor(() => expect(path()).toBe('/admin'))
    })

    it('leaves once when "Leave without waiting" is clicked just before the save lands', async () => {
      const { actor, answerJustAfter, path } = await startSave()
      await actor.click(backLink())
      // What a render throws is logged, and its error screen can be navigated away from
      // before a test looks.
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {})

      await answerJustAfter(() => leaveButton().click(), saved())

      await waitFor(() => expect(path()).toBe('/admin'))
      expect(
        await screen.findByRole('heading', { name: 'Households' }),
      ).toBeInTheDocument()
      expect(errors).not.toHaveBeenCalled()
      errors.mockRestore()
    })

    it('drops a link clicked just before the save fails', async () => {
      const { answerJustAfter, path } = await startSave()

      await answerJustAfter(() => backLink().click(), failed())

      await screen.findByRole('alert')
      expect(screen.queryByText(NOTE)).not.toBeInTheDocument()
      expect(path()).toBe('/admin/households/7')
    })

    it('leaves once when "Leave without waiting" is clicked twice at once', async () => {
      const { actor, path } = await startSave()
      await actor.click(backLink())
      // What a click handler throws is reported to the window, not to the test.
      const thrown = vi.fn((event: ErrorEvent) => event.preventDefault())
      window.addEventListener('error', thrown)

      await act(async () => {
        leaveButton().click()
        leaveButton().click()
      })

      await waitFor(() => expect(path()).toBe('/admin'))
      window.removeEventListener('error', thrown)
      expect(thrown).not.toHaveBeenCalled()
    })

    it('forgets a hold that a later navigation cancelled', async () => {
      const { actor, router, answerWith } = await startSave()
      await actor.click(backLink())
      await act(() => router.navigate('/admin/households/7'))
      expect(screen.queryByText(NOTE)).not.toBeInTheDocument()

      await answerWith(saved())

      expect(await screen.findByText('Address saved')).toBeInTheDocument()
      expect(screen.queryByLabelText('City')).not.toBeInTheDocument()
    })

    it('scrolls the note into view for each held click, without moving focus', async () => {
      const { actor } = await startSave()
      expect(scrollIntoView).not.toHaveBeenCalled()

      await actor.click(backLink())

      expect(scrollIntoView).toHaveBeenCalledWith({
        block: 'nearest',
        behavior: 'instant',
      })
      expect(scrollIntoView.mock.contexts[0]).toHaveTextContent(NOTE)
      expect(backLink()).toHaveFocus()

      // Clicked again, perhaps having scrolled back up.
      await actor.click(backLink())

      expect(scrollIntoView).toHaveBeenCalledTimes(2)
    })

    it('stays on a clicked link, says why, and leaves once saved', async () => {
      const { actor, answerWith, path } = await startSave()
      expect(screen.queryByText(NOTE)).not.toBeInTheDocument()

      await actor.click(backLink())

      expect(screen.getByText(NOTE).closest('[role="status"]')).not.toBeNull()
      expect(path()).toBe('/admin/households/7')
      expect(fields().line2).toHaveValue('Apt 4')

      await answerWith(saved())

      await waitFor(() => expect(path()).toBe('/admin'))
    })

    it('stays for good when the save fails, showing why', async () => {
      const { actor, answerWith, path } = await startSave()
      await actor.click(backLink())

      await answerWith(failed())

      expect(await screen.findByRole('alert')).toHaveTextContent(
        "Couldn't save the address. Try again.",
      )
      expect(screen.queryByText(NOTE)).not.toBeInTheDocument()
      expect(path()).toBe('/admin/households/7')
      expect(fields().line2).toHaveValue('Apt 4')

      // Nothing is out any more, so the link works.
      await actor.click(backLink())

      expect(path()).toBe('/admin')
    })

    it('keeps the focus when the button holding it goes away', async () => {
      const { actor, answerWith } = await startSave()
      await actor.click(backLink())
      act(() => leaveButton().focus())

      await answerWith(failed())

      await screen.findByRole('alert')
      expect(saveButton()).toHaveFocus()
    })

    it('leaves at once on "Leave without waiting"', async () => {
      const { actor, path } = await startSave()
      await actor.click(backLink())

      await actor.click(leaveButton())

      await waitFor(() => expect(path()).toBe('/admin'))
    })

    it('sends a later save only after the one left behind, which could undo it', async () => {
      const { actor, answerWith, puts, router } = await startSave()
      await actor.click(backLink())
      await actor.click(leaveButton())
      await act(() => router.navigate('/admin/households/7'))
      await openForm()
      await actor.type(fields().line2, 'Apt 5')

      await actor.click(saveButton())
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(puts()).toHaveLength(1)

      await answerWith(saved())
      await waitFor(() => expect(puts()).toHaveLength(2))
      expect(String(puts()[1][1]?.body)).toContain('Apt 5')
      expect(await screen.findByText('Address saved')).toBeInTheDocument()
    })

    it("leaves another household's form alone when an abandoned save is rejected", async () => {
      const { actor, answerWith, router } = await startSave()
      await actor.click(backLink())
      await actor.click(leaveButton())
      await act(() => router.navigate('/admin/households/8'))
      await screen.findByRole('heading', { name: 'John Doe' })
      await openForm()
      await actor.click(fields().zip)

      await answerWith(
        Response.json(
          { detail: [{ loc: ['body', 'line1'], type: 'value_error' }] },
          { status: 422 },
        ),
      )
      await new Promise((resolve) => setTimeout(resolve, 50))

      expect(fields().zip).toHaveFocus()
    })

    it('holds the Back button too', async () => {
      const { router, answerWith, path } = await startSave(
        '/admin/households/8',
      )

      await act(() => router.navigate(-1))

      expect(screen.getByText(NOTE)).toBeInTheDocument()
      expect(path()).toBe('/admin/households/7')

      await answerWith(saved())

      await waitFor(() => expect(path()).toBe('/admin/households/8'))
    })

    it('ignores a navigation to the same page', async () => {
      const { router } = await startSave()

      await act(() => router.navigate('/admin/households/7'))

      expect(screen.queryByText(NOTE)).not.toBeInTheDocument()
    })

    it('goes to the login page when a held save ends in a 401', async () => {
      const { actor, answerWith, path } = await startSave()
      await actor.click(backLink())

      await answerWith(unauthorized())

      await waitFor(() => expect(path()).toBe('/admin/login'))
    })

    it('never holds the way to the login page', async () => {
      const { state, router, path } = await startSave()
      // Held once, it would still get there, after the form had gone: so watch for the hold.
      let wasHeld = false
      router.subscribe(({ blockers }) => {
        wasHeld ||= [...blockers.values()].some((b) => b.state === 'blocked')
      })
      // Another request finds the session gone while the save is still out.
      state.get = unauthorized

      await comeBack()

      await waitFor(() => expect(path()).toBe('/admin/login'))
      expect(wasHeld).toBe(false)
    })

    it('lets an unsaved edit go without a warning', async () => {
      fakeHousehold()
      const router = renderRoute('/admin/households/7')
      const actor = await openForm()
      await actor.type(fields().line2, 'Apt 4')

      await actor.click(backLink())

      expect(router.state.location.pathname).toBe('/admin')
    })

    it('asks before the tab closes, only while a save is out', async () => {
      // False once a listener has cancelled the event, which brings up the browser's prompt.
      const closes = () =>
        window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
      const answer = held()
      fakeHousehold(household(), answer.reply)
      renderRoute('/admin/households/7')
      const actor = await openForm()
      await actor.type(fields().line2, 'Apt 4')
      expect(closes()).toBe(true)

      await actor.click(saveButton())

      await waitFor(() => expect(closes()).toBe(false))

      await act(async () => answer.release(failed()))

      await screen.findByRole('alert')
      expect(closes()).toBe(true)
    })
  })
})

describe('the history after an address save', () => {
  const entry = (id: number, subject: string) =>
    historyEntry({ id, table: 'household', subject })

  const history = () => within(screen.getByRole('region', { name: 'History' }))

  async function save() {
    const tab = user()
    await tab.click(screen.getByRole('button', { name: 'Replace address' }))
    await tab.type(fields().line2, 'Apt 4')
    await tab.click(saveButton())
    await screen.findByText('Address saved')
  }

  it('is read again, with the new change', async () => {
    let stored = [entry(1, 'Before')]
    const { state } = fakeHousehold(household(), () => {
      stored = [entry(2, 'After'), ...stored]
      return saved()
    })
    state.history = () => historyPage(stored)
    renderRoute('/admin/households/7')
    await screen.findByText(/Before/)

    await save()

    expect(await history().findByText(/After/)).toBeInTheDocument()
  })

  // The save cancels reads under the household's key, the history among them.
  it('is not left empty when its first read is still out', async () => {
    const first = held()
    let reads = 0
    const { state } = fakeHousehold()
    state.history = () =>
      reads++ === 0 ? first.reply() : historyPage([entry(2, 'After')])
    renderRoute('/admin/households/7')
    await screen.findByRole('button', { name: 'Replace address' })
    await waitFor(() => expect(reads).toBe(1))

    await save()
    expect(await history().findByText(/After/)).toBeInTheDocument()

    await act(async () => first.release(historyPage([entry(1, 'Before')])))
    expect(history().queryByText(/Before/)).not.toBeInTheDocument()
    expect(history().queryByText('Loading…')).not.toBeInTheDocument()
  })

  it('is read again when an older page is still out', async () => {
    let stored = [entry(2, 'Newer')]
    const older = held()
    const { state } = fakeHousehold(household(), () => {
      stored = [entry(3, 'After'), ...stored]
      return saved()
    })
    let reads = 0
    state.history = () => historyPage(stored, 2)
    const fake = globalThis.fetch
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      if (url !== `${HOUSEHOLD}/history?before=2`) return fake(url, init)
      reads++
      return older.reply()
    })
    renderRoute('/admin/households/7')
    await screen.findByText(/Newer/)
    await user().click(screen.getByRole('button', { name: 'Show older' }))
    expect(reads).toBe(1)

    await save()

    expect(await history().findByText(/After/)).toBeInTheDocument()
    expect(history().getByText(/Newer/)).toBeInTheDocument()
    const button = history().getByRole('button', { name: 'Show older' })
    expect(button).not.toHaveAttribute('aria-disabled', 'true')
  })
})
