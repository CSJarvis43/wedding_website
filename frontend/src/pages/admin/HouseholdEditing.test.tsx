import { onlineManager } from '@tanstack/react-query'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderRoute } from '../../test/renderRoute'
import { stubFetch } from '../../test/stubFetch'

const BASE = '/api/admin/households/7'

const jane = {
  id: 1,
  first_name: 'Jane',
  last_name: 'Doe',
  nickname: null,
  added_by_household: false,
  maybe: false,
  email: 'jane@example.com',
  phone: '+12025550100',
}

// Widened, so a test can use a guest without contacts.
type Guest = Omit<typeof jane, 'email' | 'phone'> & {
  email: string | null
  phone: string | null
}

const household = {
  id: 7,
  display_name: 'The Doe Family',
  plus_one_allowance: 1,
  guests: [jane] as Guest[],
  address: null,
  address_submitted_at: null,
  links: { address: 'https://example.com/h/fake-token-000000000011/address' },
}

const noContent = () => new Response(null, { status: 204 })
const conflict = (detail: string) => () =>
  Response.json({ detail }, { status: 409 })
const invalid = (field: string) => () =>
  Response.json(
    { detail: [{ loc: ['body', field], type: 'value_error' }] },
    { status: 422 },
  )

type Writes = Record<string, (init?: RequestInit) => Response>

// GET returns the household as it is now; a write at a URL in `writes` answers it.
function stub(writes: Writes = {}, current = { ...household }) {
  const handlers: Writes = {
    '/api/admin/me': () => Response.json({ email: 'admin@example.com' }),
    ...writes,
  }
  const write = handlers[BASE]
  handlers[BASE] = (init) =>
    init?.method && write ? write(init) : Response.json(current)
  return stubFetch(handlers)
}

function sent(
  fetchMock: ReturnType<typeof stubFetch>,
  method: string,
): unknown[] {
  return fetchMock.mock.calls
    .filter(([, init]) => init?.method === method)
    .map(([url, init]) => [
      url,
      init?.body ? JSON.parse(String(init.body)) : undefined,
    ])
}

async function open(button: string) {
  const user = userEvent.setup()
  renderRoute('/admin/households/7')
  await user.click(await screen.findByRole('button', { name: button }))
  const dialog = within(await screen.findByRole('dialog'))
  return { user, dialog }
}

afterEach(() => {
  vi.unstubAllGlobals()
  onlineManager.setOnline(true)
})

describe('editing a household', () => {
  it('saves the name and allowance and shows them', async () => {
    const current = { ...household }
    const fetchMock = stub(
      {
        [BASE]: () => {
          current.display_name = 'The Roe Family'
          return noContent()
        },
      },
      current,
    )
    const { user, dialog } = await open('Edit household')

    const name = dialog.getByLabelText('Household name')
    expect(name).toHaveValue('The Doe Family')
    await user.clear(name)
    await user.type(name, 'The Roe Family')
    await user.selectOptions(dialog.getByLabelText('Plus-ones allowed'), '2')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(
      await screen.findByRole('heading', { name: 'The Roe Family' }),
    ).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(sent(fetchMock, 'PATCH')).toEqual([
      [BASE, { display_name: 'The Roe Family', plus_one_allowance: 2 }],
    ])
  })

  it('shows why it was refused and keeps what was typed', async () => {
    stub({ [BASE]: conflict('Another household already has that name.') })
    const { user, dialog } = await open('Edit household')

    await user.type(dialog.getByLabelText('Household name'), ' Two')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'Another household already has that name.',
    )
    expect(dialog.getByLabelText('Household name')).toHaveValue(
      'The Doe Family Two',
    )
  })

  it('asks for a name without sending a blank one', async () => {
    const fetchMock = stub()
    const { user, dialog } = await open('Edit household')

    await user.clear(dialog.getByLabelText('Household name'))
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    const name = dialog.getByLabelText('Household name')
    expect(name).toHaveAccessibleDescription('Enter a name.')
    expect(name).toHaveFocus()
    expect(sent(fetchMock, 'PATCH')).toEqual([])
  })

  it('marks a field the server rejects', async () => {
    stub({ [BASE]: invalid('display_name') })
    const { user, dialog } = await open('Edit household')
    await user.type(dialog.getByLabelText('Household name'), '!')

    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(dialog.getByLabelText('Household name')).toHaveAttribute(
        'aria-invalid',
        'true',
      ),
    )
  })

  it('goes to the login page when the session has ended', async () => {
    stub({ [BASE]: () => new Response(null, { status: 401 }) })
    const user = userEvent.setup()
    const router = renderRoute('/admin/households/7')
    await user.click(
      await screen.findByRole('button', { name: 'Edit household' }),
    )

    await user.type(screen.getByLabelText('Household name'), '!')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )
  })
})

describe('adding and editing guests', () => {
  const GUEST = `${BASE}/guests/1`

  it('adds a guest, sending blank optional fields as null', async () => {
    const current = { ...household }
    const john = {
      ...jane,
      id: 2,
      first_name: 'John',
      email: null,
      phone: null,
    }
    const fetchMock = stub(
      {
        [`${BASE}/guests`]: () => {
          current.guests = [jane, john]
          return Response.json({ id: 2 }, { status: 201 })
        },
      },
      current,
    )
    const { user, dialog } = await open('Add guest')

    await user.type(dialog.getByLabelText('First name'), 'John')
    await user.type(dialog.getByLabelText('Last name'), 'Doe')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('John Doe')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(sent(fetchMock, 'POST')).toEqual([
      [
        `${BASE}/guests`,
        {
          first_name: 'John',
          last_name: 'Doe',
          nickname: null,
          email: null,
          phone: null,
          maybe: false,
        },
      ],
    ])
  })

  it('adds an undecided person as a maybe', async () => {
    const fetchMock = stub({
      [`${BASE}/guests`]: () => Response.json({ id: 2 }, { status: 201 }),
    })
    const { user, dialog } = await open('Add guest')

    await user.type(dialog.getByLabelText('First name'), 'John')
    await user.type(dialog.getByLabelText('Last name'), 'Doe')
    await user.click(dialog.getByLabelText('Maybe (not invited yet)'))
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(sent(fetchMock, 'POST')).toHaveLength(1))
    expect(sent(fetchMock, 'POST')).toEqual([
      [`${BASE}/guests`, expect.objectContaining({ maybe: true })],
    ])
  })

  it('marks a maybe guest invited, sending only that', async () => {
    const fetchMock = stub(
      { [GUEST]: noContent },
      { ...household, guests: [{ ...jane, maybe: true }] },
    )
    const { user, dialog } = await open('Edit Jane Doe')

    const box = dialog.getByLabelText('Maybe (not invited yet)')
    expect(box).toBeChecked()
    await user.click(box)
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(sent(fetchMock, 'PATCH')).toEqual([[GUEST, { maybe: false }]])
  })

  it('offers no maybe for a plus-one the household added', async () => {
    stub({}, { ...household, guests: [{ ...jane, added_by_household: true }] })
    const { dialog } = await open('Edit Jane Doe')

    expect(dialog.queryByLabelText('Maybe (not invited yet)')).toBeNull()
  })

  it("edits a guest from what's stored, and clears a contact", async () => {
    const fetchMock = stub({ [GUEST]: noContent })
    const { user, dialog } = await open('Edit Jane Doe')

    expect(dialog.getByLabelText('First name')).toHaveValue('Jane')
    expect(dialog.getByLabelText('Phone (optional)')).toHaveValue(
      '+12025550100',
    )
    await user.clear(dialog.getByLabelText('Email (optional)'))
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // Only what was edited, so a form opened before another change can't undo it.
    expect(sent(fetchMock, 'PATCH')).toEqual([[GUEST, { email: null }]])
  })

  it.each(['Edit Jane Doe', 'Edit household'])(
    '%s: saving an untouched form closes it and sends nothing',
    async (button) => {
      const fetchMock = stub({ [GUEST]: noContent })
      const { user, dialog } = await open(button)

      await user.click(dialog.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(sent(fetchMock, 'PATCH')).toEqual([])
    },
  )

  it('sends a field typed back to what it was, in case a lost save changed it', async () => {
    const fetchMock = stub({ [GUEST]: noContent })
    const { user, dialog } = await open('Edit Jane Doe')
    const first = dialog.getByLabelText('First name')

    await user.type(first, 't{Backspace}')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(sent(fetchMock, 'PATCH')).toEqual([[GUEST, { first_name: 'Jane' }]])
  })

  it('sends only the plus-ones when only they were changed', async () => {
    const fetchMock = stub({ [BASE]: noContent })
    const { user, dialog } = await open('Edit household')

    await user.selectOptions(dialog.getByLabelText('Plus-ones allowed'), '3')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(sent(fetchMock, 'PATCH')).toEqual([
      [BASE, { plus_one_allowance: 3 }],
    ])
  })

  it('asks for both names without sending', async () => {
    const fetchMock = stub()
    const { user, dialog } = await open('Add guest')

    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(dialog.getByLabelText('First name')).toHaveAccessibleDescription(
      'Enter a first name.',
    )
    expect(dialog.getByLabelText('Last name')).toHaveAccessibleDescription(
      'Enter a last name.',
    )
    expect(dialog.getByLabelText('First name')).toHaveFocus()
    expect(sent(fetchMock, 'POST')).toEqual([])
  })

  it('marks a contact the server rejects', async () => {
    stub({ [GUEST]: invalid('phone') })
    const { user, dialog } = await open('Edit Jane Doe')

    await user.type(dialog.getByLabelText('First name'), 't')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(
        dialog.getByLabelText('Phone (optional)'),
      ).toHaveAccessibleDescription('Check the phone number.'),
    )
  })

  it('shows that a name is already in the household', async () => {
    stub({
      [`${BASE}/guests`]: conflict(
        'Another guest in this household already has that name.',
      ),
    })
    const { user, dialog } = await open('Add guest')

    await user.type(dialog.getByLabelText('First name'), 'Jane')
    await user.type(dialog.getByLabelText('Last name'), 'Doe')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'already has that name',
    )
  })
})

describe('adding a household', () => {
  it('adds it from the list and opens its page', async () => {
    const fetchMock = stubFetch({
      '/api/admin/me': () => Response.json({ email: 'admin@example.com' }),
      '/api/admin/households': (init) =>
        init?.method
          ? Response.json({ id: 7 }, { status: 201 })
          : Response.json([]),
      [BASE]: () => Response.json({ ...household, guests: [] }),
    })
    const user = userEvent.setup()
    const router = renderRoute('/admin')

    await user.click(
      await screen.findByRole('button', { name: 'Add household' }),
    )
    const dialog = within(await screen.findByRole('dialog'))
    await user.type(dialog.getByLabelText('Household name'), 'The Doe Family')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/households/7'),
    )
    expect(sent(fetchMock, 'POST')).toEqual([
      [
        '/api/admin/households',
        { display_name: 'The Doe Family', plus_one_allowance: 0 },
      ],
    ])
  })
})

describe('removing', () => {
  const GUEST = `${BASE}/guests/1`

  it.each(['Remove household', 'Remove Jane Doe'])(
    '%s: Cancel changes nothing',
    async (button) => {
      const fetchMock = stub()
      const { user, dialog } = await open(button)

      await user.click(dialog.getByRole('button', { name: 'Cancel' }))

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(sent(fetchMock, 'DELETE')).toEqual([])
      expect(screen.getByRole('button', { name: button })).toHaveFocus()
    },
  )

  it('removes a guest and moves focus to the guest list', async () => {
    const current = { ...household }
    const fetchMock = stub(
      {
        [GUEST]: () => {
          current.guests = []
          return noContent()
        },
      },
      current,
    )
    const { user, dialog } = await open('Remove Jane Doe')

    await user.click(dialog.getByRole('button', { name: 'Remove' }))

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Guests' })).toHaveFocus(),
    )
    expect(screen.queryByText('Jane Doe')).toBeNull()
    expect(sent(fetchMock, 'DELETE')).toEqual([[GUEST, undefined]])
  })

  it('removes a household and returns to the list', async () => {
    const fetchMock = stubFetch({
      '/api/admin/me': () => Response.json({ email: 'admin@example.com' }),
      '/api/admin/households': () => Response.json([]),
      [BASE]: (init) => (init?.method ? noContent() : Response.json(household)),
    })
    const user = userEvent.setup()
    const router = renderRoute('/admin/households/7')

    await user.click(
      await screen.findByRole('button', { name: 'Remove household' }),
    )
    const dialog = within(await screen.findByRole('dialog'))
    await user.click(dialog.getByRole('button', { name: 'Remove' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'))
    expect(sent(fetchMock, 'DELETE')).toEqual([[BASE, undefined]])
    // It's gone, so asking for it again would only flash "Household not found".
    const reads = fetchMock.mock.calls.filter(
      ([url, init]) => url === BASE && !init?.method,
    )
    expect(reads).toHaveLength(1)
  })

  it('says when removing fails, and stays open', async () => {
    stub({ [GUEST]: () => new Response(null, { status: 500 }) })
    const { user, dialog } = await open('Remove Jane Doe')

    await user.click(dialog.getByRole('button', { name: 'Remove' }))

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      "Couldn't remove. Try again.",
    )
  })
})

describe('while and after saving', () => {
  it('announces a field the server rejects', async () => {
    stub({ [`${BASE}/guests/1`]: invalid('phone') })
    const { user, dialog } = await open('Edit Jane Doe')

    await user.type(dialog.getByLabelText('First name'), 't')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'Check the phone number.',
    )
  })

  // A natively disabled button drops keyboard focus in a real browser (jsdom keeps it).
  it('keeps Save focusable, and sends once', async () => {
    const fetchMock = stubFetch({
      '/api/admin/me': () => Response.json({ email: 'admin@example.com' }),
      [BASE]: (init) =>
        init?.method
          ? new Promise<Response>(() => {})
          : Response.json(household),
    })
    const { user, dialog } = await open('Edit household')
    await user.type(dialog.getByLabelText('Household name'), '!')
    const save = dialog.getByRole('button', { name: 'Save' })

    await user.click(save)
    await waitFor(() => expect(save).toHaveAttribute('aria-disabled', 'true'))
    await user.keyboard('{Enter}')

    expect(save).not.toHaveAttribute('disabled')
    expect(save).toHaveFocus()
    expect(sent(fetchMock, 'PATCH')).toHaveLength(1)
  })

  it.each([
    ['Edit Jane Doe', 'First name', `${BASE}/guests/1`],
    ['Edit household', 'Household name', BASE],
  ])(
    '%s: holds the fields while saving, so nothing typed is thrown away',
    async (button, label, url) => {
      stubFetch({
        '/api/admin/me': () => Response.json({ email: 'admin@example.com' }),
        [BASE]: () => Response.json(household),
        [url]: (init) =>
          init?.method
            ? new Promise<Response>(() => {})
            : Response.json(household),
      })
      const { user, dialog } = await open(button)
      const field = dialog.getByLabelText(label)
      await user.type(field, '2')
      const typed = (field as HTMLInputElement).value
      await user.click(dialog.getByRole('button', { name: 'Save' }))
      await dialog.findByRole('button', { name: 'Saving…' })

      await user.type(field, ' and more')

      expect(field).toHaveValue(typed)
      expect(field).toHaveAttribute('aria-disabled', 'true')
      expect(field).toHaveFocus()
      if (button === 'Edit household') {
        const plusOnes = dialog.getByLabelText('Plus-ones allowed')
        await user.selectOptions(plusOnes, '5')
        expect(plusOnes).toHaveValue('1')
      }
    },
  )

  it('reads the household again when the answer to a save is lost', async () => {
    const fetchMock = stubFetch({
      '/api/admin/me': () => Response.json({ email: 'admin@example.com' }),
      [BASE]: (init) =>
        init?.method
          ? Promise.reject(new TypeError('Failed to fetch'))
          : Response.json(household),
    })
    const { user, dialog } = await open('Edit household')
    await user.type(dialog.getByLabelText('Household name'), '2')
    const reads = () =>
      fetchMock.mock.calls.filter(
        ([url, init]) => url === BASE && !init?.method,
      ).length
    const before = reads()

    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await dialog.findByRole('alert')
    await waitFor(() => expect(reads()).toBeGreaterThan(before))
  })

  it('fails a save made offline at once, and sends nothing later', async () => {
    const fetchMock = stubFetch({
      '/api/admin/me': () => Response.json({ email: 'admin@example.com' }),
      [BASE]: (init) =>
        init?.method
          ? Promise.reject(new TypeError('Failed to fetch'))
          : Response.json(household),
    })
    const { user, dialog } = await open('Edit household')
    await user.type(dialog.getByLabelText('Household name'), '2')
    act(() => onlineManager.setOnline(false))
    const writes = () =>
      fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH').length

    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(await dialog.findByRole('alert')).toBeInTheDocument()
    expect(writes()).toBe(1)
    await user.click(dialog.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    act(() => onlineManager.setOnline(true))
    expect(writes()).toBe(1)
  })

  it('never lists a household after it was removed', async () => {
    let listed = [
      {
        id: 7,
        display_name: 'The Doe Family',
        guest_count: 1,
        has_address: false,
      },
    ]
    stubFetch({
      '/api/admin/me': () => Response.json({ email: 'admin@example.com' }),
      '/api/admin/households': () => Response.json(listed),
      [BASE]: (init) => {
        if (!init?.method) return Response.json(household)
        listed = []
        return noContent()
      },
    })
    const user = userEvent.setup()
    const router = renderRoute('/admin')
    await user.click(
      await screen.findByRole('link', { name: 'The Doe Family' }),
    )
    await user.click(
      await screen.findByRole('button', { name: 'Remove household' }),
    )
    const dialog = within(await screen.findByRole('dialog'))
    // Looked at the moment the list is back, before any later refetch could tidy it.
    let listedOnArrival: boolean | undefined
    router.subscribe(({ location }) => {
      if (location.pathname !== '/admin') return
      queueMicrotask(() => {
        listedOnArrival ??=
          screen.queryByRole('link', { name: 'The Doe Family' }) !== null
      })
    })

    await user.click(dialog.getByRole('button', { name: 'Remove' }))

    expect(await screen.findByText('No households yet.')).toBeInTheDocument()
    expect(listedOnArrival).toBe(false)
  })
})
