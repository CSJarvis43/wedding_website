import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  type AdminItem,
  REGISTRY_ADMIN_KEY,
  REGISTRY_ITEMS_KEY,
} from '../../lib/registry'
import { renderRoute } from '../../test/renderRoute'
import { stubFetch } from '../../test/stubFetch'

const me = () => Response.json({ email: 'admin@example.com' })

function item(id: number, name: string, changes: Partial<AdminItem> = {}) {
  return {
    id,
    name,
    note: null,
    price_cents: null,
    store_url: `https://store.example.com/item-${id}`,
    image_url: null,
    desired: 4,
    claimed: 0,
    position: id - 1,
    over_claimed: false,
    admin_marks: [],
    ...changes,
  }
}

function listOf(
  items: AdminItem[],
  gate = { revealed: false, reveal_at: '2099-01-01T00:00:00Z' },
) {
  return Response.json({ ...gate, items })
}

const list = () => listOf([])

async function rows() {
  const items = await screen.findByRole('list', { name: 'Registry items' })
  // The gifts only: a row has its own list of claimers.
  return within(items)
    .getAllByRole('listitem')
    .filter((row) => row.parentElement === items)
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type Fetch = ReturnType<typeof stubFetch>

// The requests that change something, as [method, url, body].
function writes(fetchMock: Fetch) {
  return fetchMock.mock.calls
    .filter(([, init]) => init?.method && init.method !== 'GET')
    .map(([url, init]) => [
      init?.method,
      url,
      init?.body ? JSON.parse(init.body as string) : undefined,
    ])
}

async function addForm() {
  return within(await screen.findByRole('form', { name: 'Add an item' }))
}

async function addItem(values: Record<string, string>) {
  const user = userEvent.setup()
  const form = await addForm()
  for (const [label, value] of Object.entries(values)) {
    const field = form.getByLabelText(label)
    await user.clear(field)
    if (value) await user.type(field, value)
  }
  await user.click(form.getByRole('button', { name: 'Add item' }))
  return form
}

const VALID = {
  Name: 'Dutch oven',
  'Store link': 'https://store.example.com/dutch-oven',
}

describe('RegistryAdminPage', () => {
  it('sends a visitor who is not logged in to the login page', async () => {
    stubFetch({
      '/api/admin/me': () =>
        Response.json({ detail: 'Not logged in' }, { status: 401 }),
    })
    const router = renderRoute('/admin/registry')

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )
  })

  it('marks Registry current in the admin navigation', async () => {
    stubFetch({ '/api/admin/me': me, '/api/admin/registry/items': list })
    renderRoute('/admin/registry')

    const nav = await screen.findByRole('navigation', { name: 'Admin' })
    expect(within(nav).getByRole('link', { name: 'Registry' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(
      within(nav).getByRole('link', { name: 'Households' }),
    ).not.toHaveAttribute('aria-current')
    expect(
      screen.getByRole('heading', { level: 1, name: 'Registry' }),
    ).toBeInTheDocument()
  })

  it('lists the items in the served order with their details', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () =>
        listOf([
          item(3, 'Dutch oven', {
            note: 'Any color',
            price_cents: 35000,
          }),
          item(1, 'Bath towels', { desired: 2, claimed: 2 }),
          item(2, 'Cheese board', {
            claimed: 5,
            over_claimed: true,
          }),
        ]),
    })
    renderRoute('/admin/registry')

    const [oven, towels, board] = await rows()
    expect(
      within(oven).getByRole('heading', { name: 'Dutch oven' }),
    ).toBeInTheDocument()
    expect(within(oven).getByText('Any color')).toBeInTheDocument()
    expect(within(oven).getByText('$350.00')).toBeInTheDocument()
    expect(within(oven).getByText('0 of 4 claimed')).toBeInTheDocument()
    expect(within(towels).getByText('Bath towels')).toBeInTheDocument()
    expect(within(towels).getByText('2 of 2 claimed')).toBeInTheDocument()
    expect(within(towels).queryByText(/\$/)).toBeNull()
    expect(within(board).getByText('5 of 4 claimed')).toBeInTheDocument()
  })

  it('flags a gift claimed more times than it is wanted', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () =>
        listOf([
          item(3, 'Dutch oven', { claimed: 6, over_claimed: true }),
          item(1, 'Bath towels', { claimed: 4 }),
        ]),
    })
    renderRoute('/admin/registry')

    const [oven, towels] = await rows()
    expect(
      within(oven).getByText('2 more claimed than you asked for'),
    ).toBeInTheDocument()
    expect(within(towels).queryByText(/more claimed/)).toBeNull()
    // It's how things stand, not something that just happened.
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says so when there are no items', async () => {
    stubFetch({ '/api/admin/me': me, '/api/admin/registry/items': list })
    renderRoute('/admin/registry')

    expect(await screen.findByText('No items yet.')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Registry items' })).toBeNull()
  })

  it('shows an alert when the list fails to load', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () => new Response(null, { status: 500 }),
    })
    renderRoute('/admin/registry')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't load the registry. Try again.",
    )
  })

  it('goes to the login page when the session has expired', async () => {
    let loggedIn = true
    stubFetch({
      '/api/admin/me': () =>
        loggedIn
          ? me()
          : Response.json({ detail: 'Not logged in' }, { status: 401 }),
      '/api/admin/registry/items': () => {
        loggedIn = false
        return Response.json({ detail: 'Not logged in' }, { status: 401 })
      },
    })
    const router = renderRoute('/admin/registry')

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )
  })

  it('logs out from the registry page', async () => {
    let loggedIn = true
    stubFetch({
      '/api/admin/me': () =>
        loggedIn
          ? me()
          : Response.json({ detail: 'Not logged in' }, { status: 401 }),
      '/api/admin/registry/items': list,
      '/api/admin/logout': () => {
        loggedIn = false
        return new Response(null, { status: 204 })
      },
    })
    const router = renderRoute('/admin/registry')

    await userEvent.click(
      await screen.findByRole('button', { name: 'Log out' }),
    )

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )
  })
})

describe('who claimed what', () => {
  // 8pm on November 19 in Colorado, already the 20th in UTC.
  const REVEAL_AT = '2027-11-20T03:00:00Z'
  const SECRET =
    'Who claimed what appears on November 19, 2027. Until then, you only see how many are covered.'

  const claimer = (
    claim_id: number,
    display_name: string,
    quantity: number,
    created_at: string,
  ) => ({
    claim_id,
    household_id: claim_id,
    display_name,
    quantity,
    created_at,
  })

  function show(revealed: boolean, items: AdminItem[]) {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () =>
        listOf(items, { revealed, reveal_at: REVEAL_AT }),
    })
    renderRoute('/admin/registry')
    return rows()
  }

  it('says when the names will appear, until then', async () => {
    await show(false, [item(3, 'Dutch oven', { claimed: 2 })])

    expect(screen.getByText(SECRET)).toBeInTheDocument()
    expect(screen.queryByText('From')).toBeNull()
  })

  it('lists each claim under its gift from the reveal on', async () => {
    const [oven] = await show(true, [
      item(3, 'Dutch oven', {
        claimed: 3,
        claimers: [
          claimer(1, 'The Doe Family', 2, '2027-03-01T18:00:00Z'),
          // Still March 1 in Colorado.
          claimer(2, 'Jane Doe', 1, '2027-03-02T05:00:00Z'),
        ],
      }),
    ])

    expect(screen.queryByText(/Who claimed what appears/)).toBeNull()
    expect(within(oven).getByText('From')).toBeInTheDocument()
    const claims = within(
      within(oven).getByRole('list', { name: 'From' }),
    ).getAllByRole('listitem')
    expect(claims.map((claim) => claim.textContent)).toEqual([
      'The Doe FamilyQuantity 2 · March 1, 2027',
      'Jane DoeQuantity 1 · March 1, 2027',
    ])
  })

  it('has no "From" for a gift nobody claimed', async () => {
    const [oven] = await show(true, [item(3, 'Dutch oven', { claimers: [] })])

    expect(within(oven).queryByText('From')).toBeNull()
  })
})

describe('a gift’s picture', () => {
  afterEach(() => focusManager.setFocused(undefined))

  const PICTURE = 'https://pictures.example.com/oven.jpg'

  async function show(image_url: string | null) {
    const server = { image_url }
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () =>
        listOf([item(3, 'Dutch oven', { image_url: server.image_url })]),
    })
    renderRoute('/admin/registry')
    const [row] = await rows()
    return { row, server }
  }

  const placeholder = (row: HTMLElement) =>
    within(row).queryByRole('img', { name: 'No picture' })

  it('is shown beside the name, and only for the eye', async () => {
    const { row } = await show(PICTURE)

    const picture = row.querySelector('img')
    expect(picture).toHaveAttribute('src', PICTURE)
    expect(picture).toHaveAttribute('alt', '')
    expect(picture).toHaveAttribute('loading', 'lazy')
    expect(placeholder(row)).toBeNull()
  })

  it.each([
    ['there is none', null],
    ['it does not load', PICTURE],
  ])('gives way to "No picture" when %s', async (_, url) => {
    const { row } = await show(url)

    const picture = row.querySelector('img')
    if (picture) fireEvent.error(picture)

    expect(placeholder(row)).toHaveTextContent('No picture')
    expect(row.querySelector('img')).toBeNull()
  })

  it('is tried again when the link changes', async () => {
    const { row, server } = await show(PICTURE)
    fireEvent.error(row.querySelector('img')!)

    server.image_url = 'https://pictures.example.com/other.jpg'
    refetch()

    await waitFor(() =>
      expect(row.querySelector('img')).toHaveAttribute('src', server.image_url),
    )
    expect(placeholder(row)).toBeNull()
  })
})

describe('the remove question for a claimed gift', () => {
  const mark = (id: number, quantity: number) => ({
    id,
    quantity,
    created_at: '2027-03-01T18:00:00Z',
  })
  const WARNING =
    'Remove Dutch oven? Its claims are kept, and it moves to "Removed gifts".'

  async function ask(changes: Partial<AdminItem>) {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () =>
        listOf([item(3, 'Dutch oven', changes)]),
    })
    renderRoute('/admin/registry')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Remove Dutch oven' }),
    )
  }

  it.each([
    ['only households claimed it', { claimed: 2 }],
    [
      'households claimed more than was marked',
      { claimed: 3, admin_marks: [mark(1, 2)] },
    ],
  ])('warns that the names go when %s', async (_, changes) => {
    await ask(changes)

    for (const name of ['Confirm', 'Cancel']) {
      expect(screen.getByRole('button', { name })).toHaveAccessibleDescription(
        WARNING,
      )
    }
  })

  it('says nothing more when every claim is a mark of ours', async () => {
    await ask({ claimed: 3, admin_marks: [mark(1, 2), mark(2, 1)] })

    expect(
      screen.getByRole('button', { name: 'Cancel' }),
    ).toHaveAccessibleDescription('Remove Dutch oven?')
  })
})

describe('adding a registry item', () => {
  it('asks for a name and sends nothing when submitted empty', async () => {
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': list,
    })
    renderRoute('/admin/registry')

    const form = await addItem({})

    expect(form.getByText('Enter a name.')).toBeInTheDocument()
    expect(form.getByLabelText('Name')).toHaveAccessibleDescription(
      'Enter a name.',
    )
    expect(form.getByLabelText('Name')).toBeInvalid()
    expect(writes(fetchMock)).toEqual([])
  })

  it('checks the store link and the quantity', async () => {
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': list,
    })
    renderRoute('/admin/registry')

    const form = await addItem({
      Name: 'Dutch oven',
      'Store link': 'ftp://x',
      'How many': '0',
    })

    expect(form.getByLabelText('Store link')).toHaveAccessibleDescription(
      'Enter a link starting with http:// or https://.',
    )
    expect(form.getByLabelText('How many')).toHaveAccessibleDescription(
      'Enter a whole number from 1 to 1000.',
    )
    expect(writes(fetchMock)).toEqual([])
  })

  it('posts the item, clears the form and refetches both lists', async () => {
    const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries')
    let items: AdminItem[] = []
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': (init) => {
        if (init?.method !== 'POST') return listOf(items)
        items = [item(1, 'Dutch oven')]
        return Response.json(items[0], { status: 201 })
      },
    })
    renderRoute('/admin/registry')

    await addItem({
      ...VALID,
      'How many': '4',
      'Price in dollars (optional)': '350',
    })

    const [row] = await rows()
    expect(within(row).getByText('Dutch oven')).toBeInTheDocument()
    expect(writes(fetchMock)).toEqual([
      [
        'POST',
        '/api/admin/registry/items',
        {
          name: 'Dutch oven',
          note: null,
          price_cents: 35000,
          store_url: 'https://store.example.com/dutch-oven',
          image_url: null,
          desired: 4,
        },
      ],
    ])
    expect((await addForm()).getByLabelText('Name')).toHaveValue('')
    // The guests' list is stale too.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: REGISTRY_ITEMS_KEY })
  })

  it('names the fields the server refused and keeps what was typed', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': (init) =>
        init?.method === 'POST'
          ? Response.json(
              {
                detail: [
                  { loc: ['body', 'store_url'], type: 'string_pattern' },
                  { loc: ['body', 'price_cents'], type: 'less_than_equal' },
                ],
              },
              { status: 422 },
            )
          : list(),
    })
    renderRoute('/admin/registry')

    const form = await addItem(VALID)

    const alert = await form.findByRole('alert')
    expect(alert).toHaveTextContent(
      'Check these fields: Store link, Price in dollars.',
    )
    expect(form.getByLabelText('Store link')).toHaveAccessibleDescription(
      'Check these fields: Store link, Price in dollars.',
    )
    expect(form.getByLabelText('Name')).toHaveValue('Dutch oven')
  })

  it("shows the server's message", async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': (init) =>
        init?.method === 'POST'
          ? Response.json({ detail: 'Registry is full.' }, { status: 409 })
          : list(),
    })
    renderRoute('/admin/registry')

    const form = await addItem(VALID)

    expect(await form.findByRole('alert')).toHaveTextContent(
      'Registry is full.',
    )
  })

  it('goes to the login page when the session expired before saving', async () => {
    let loggedIn = true
    stubFetch({
      '/api/admin/me': () =>
        loggedIn
          ? me()
          : Response.json({ detail: 'Not logged in' }, { status: 401 }),
      '/api/admin/registry/items': (init) => {
        if (init?.method !== 'POST') return list()
        loggedIn = false
        return Response.json({ detail: 'Not logged in' }, { status: 401 })
      },
    })
    const router = renderRoute('/admin/registry')

    await addItem(VALID)

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )
  })
})

describe('the item form’s help', () => {
  const HELP =
    "Paste a picture's web address. Without one, guests see a placeholder."
  const INVALID = 'Use a link starting with http:// or https://.'

  async function show() {
    stubFetch({ '/api/admin/me': me, '/api/admin/registry/items': list })
    renderRoute('/admin/registry')
    return (await addForm()).getByLabelText('Picture link (optional)')
  }

  it('says which fields can be left out', async () => {
    await show()
    const form = await addForm()

    expect(form.getByLabelText('Note (optional)')).toBeInTheDocument()
    expect(
      form.getByLabelText('Price in dollars (optional)'),
    ).toBeInTheDocument()
    for (const name of ['Name', 'Store link', 'How many']) {
      expect(form.getByLabelText(name)).toBeInTheDocument()
    }
  })

  it('describes the picture link', async () => {
    const link = await show()

    expect(link).toHaveAccessibleDescription(HELP)
  })

  it('keeps the help ahead of an error', async () => {
    const link = await show()

    await addItem({ ...VALID, 'Picture link (optional)': 'ftp://x' })

    expect(link).toHaveAccessibleDescription(`${HELP} ${INVALID}`)
    expect(link).toBeInvalid()
  })
})

const OVEN = item(3, 'Dutch oven', { note: 'Any color', price_cents: 35000 })

async function startEditing() {
  const user = userEvent.setup()
  await user.click(
    await screen.findByRole('button', { name: 'Edit Dutch oven' }),
  )
  const form = within(screen.getByRole('form', { name: 'Edit Dutch oven' }))
  const save = () => user.click(form.getByRole('button', { name: 'Save' }))
  return { user, form, save }
}

// The list holds `current`; a PATCH answers with `patched`, which may change it.
function stubItem(patched: (current: AdminItem[]) => Response) {
  const current = [OVEN]
  return stubFetch({
    '/api/admin/me': me,
    '/api/admin/registry/items': () => listOf(current),
    '/api/admin/registry/items/3': () => patched(current),
  })
}

const saved = (changes: Partial<AdminItem>) => (current: AdminItem[]) => {
  current[0] = { ...current[0], ...changes }
  return Response.json(current[0])
}

describe('editing a registry item', () => {
  it('swaps the row for a prefilled form', async () => {
    stubItem(saved({}))
    renderRoute('/admin/registry')

    const { form } = await startEditing()

    expect(form.getByLabelText('Name')).toHaveValue('Dutch oven')
    expect(form.getByLabelText('Name')).toHaveFocus()
    expect(form.getByLabelText('Note (optional)')).toHaveValue('Any color')
    expect(form.getByLabelText('Price in dollars (optional)')).toHaveValue(
      '350.00',
    )
    expect(form.getByLabelText('Store link')).toHaveValue(OVEN.store_url)
    expect(form.getByLabelText('Picture link (optional)')).toHaveValue('')
    expect(form.getByLabelText('How many')).toHaveValue('4')
    expect(screen.queryByText('0 of 4 claimed')).toBeNull()
  })

  it('sends only what changed and shows the saved item', async () => {
    const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries')
    const fetchMock = stubItem(saved({ name: 'Stand mixer' }))
    renderRoute('/admin/registry')

    const { user, form, save } = await startEditing()
    await user.clear(form.getByLabelText('Name'))
    await user.type(form.getByLabelText('Name'), 'Stand mixer')
    await save()

    expect(
      await screen.findByRole('heading', { name: 'Stand mixer' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('form', { name: /^Edit/ })).toBeNull()
    expect(writes(fetchMock)).toEqual([
      ['PATCH', '/api/admin/registry/items/3', { name: 'Stand mixer' }],
    ])
    expect(invalidate).toHaveBeenCalledWith({ queryKey: REGISTRY_ITEMS_KEY })
  })

  it('sends null for a cleared price and note', async () => {
    const fetchMock = stubItem(saved({ price_cents: null, note: null }))
    renderRoute('/admin/registry')

    const { user, form, save } = await startEditing()
    await user.clear(form.getByLabelText('Price in dollars (optional)'))
    await user.clear(form.getByLabelText('Note (optional)'))
    await save()

    await waitFor(() =>
      expect(writes(fetchMock)).toEqual([
        [
          'PATCH',
          '/api/admin/registry/items/3',
          { note: null, price_cents: null },
        ],
      ]),
    )
  })

  it('sends nothing when nothing changed', async () => {
    const fetchMock = stubItem(saved({}))
    renderRoute('/admin/registry')

    const { save } = await startEditing()
    await save()

    expect(screen.queryByRole('form', { name: /^Edit/ })).toBeNull()
    expect(writes(fetchMock)).toEqual([])
  })

  it('restores the row on Cancel without a request', async () => {
    const fetchMock = stubItem(saved({}))
    renderRoute('/admin/registry')

    const { user, form } = await startEditing()
    await user.type(form.getByLabelText('Name'), ' changed')
    await user.click(form.getByRole('button', { name: 'Cancel' }))

    expect(
      screen.getByRole('heading', { name: 'Dutch oven' }),
    ).toBeInTheDocument()
    expect(writes(fetchMock)).toEqual([])
  })

  it('shows the error and keeps the form open on a 404', async () => {
    stubItem(() => Response.json({ detail: 'Item not found' }, { status: 404 }))
    renderRoute('/admin/registry')

    const { user, form, save } = await startEditing()
    await user.type(form.getByLabelText('Name'), ' 2')
    await save()

    expect(await form.findByRole('alert')).toHaveTextContent('Item not found')
    expect(form.getByLabelText('Name')).toHaveValue('Dutch oven 2')
  })

  it('says so when the item turns out to be gone', async () => {
    stubItem((current) => {
      current.length = 0
      return Response.json({ detail: 'Item not found' }, { status: 404 })
    })
    renderRoute('/admin/registry')

    const { user, form, save } = await startEditing()
    await user.type(form.getByLabelText('Name'), ' 2')
    await save()

    expect(await screen.findByText('No items yet.')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'That item is no longer on the registry.',
    )
  })
})

describe('removing a registry item', () => {
  async function askToRemove() {
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole('button', { name: 'Remove Dutch oven' }),
    )
    return user
  }

  it('asks first and sends nothing until confirmed', async () => {
    const fetchMock = stubItem(saved({}))
    renderRoute('/admin/registry')

    await askToRemove()

    expect(screen.getByText('Remove Dutch oven?')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    expect(writes(fetchMock)).toEqual([])
  })

  it('leaves the item alone on Cancel', async () => {
    const fetchMock = stubItem(saved({}))
    renderRoute('/admin/registry')

    const user = await askToRemove()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByText('Remove Dutch oven?')).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Remove Dutch oven' }),
    ).toBeInTheDocument()
    expect(writes(fetchMock)).toEqual([])
  })

  it('deletes the item and refetches the list on Confirm', async () => {
    const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries')
    const fetchMock = stubItem((current) => {
      current.length = 0
      return new Response(null, { status: 204 })
    })
    renderRoute('/admin/registry')

    const user = await askToRemove()
    await user.click(screen.getByRole('button', { name: 'Confirm' }))

    expect(await screen.findByText('No items yet.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(writes(fetchMock)).toEqual([
      ['DELETE', '/api/admin/registry/items/3', undefined],
    ])
    expect(invalidate).toHaveBeenCalledWith({ queryKey: REGISTRY_ITEMS_KEY })
  })

  it('shows an alert and keeps the item when removing fails', async () => {
    stubItem(() => new Response(null, { status: 500 }))
    renderRoute('/admin/registry')

    const user = await askToRemove()
    await user.click(screen.getByRole('button', { name: 'Confirm' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't remove the item. Try again.",
    )
    expect(
      screen.getByRole('heading', { name: 'Dutch oven' }),
    ).toBeInTheDocument()
  })

  it('says so when the item was already gone', async () => {
    stubItem((current) => {
      current.length = 0
      return Response.json({ detail: 'Item not found' }, { status: 404 })
    })
    renderRoute('/admin/registry')

    const user = await askToRemove()
    await user.click(screen.getByRole('button', { name: 'Confirm' }))

    expect(await screen.findByText('No items yet.')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'That item is no longer on the registry.',
    )
  })
})

describe('reordering registry items', () => {
  const THREE = [
    item(1, 'Dutch oven'),
    item(2, 'Bath towels'),
    item(3, 'Cheese board'),
  ]

  // The list serves the items in the order last saved by `put`.
  function stubOrder(put: (ids: number[]) => Response | Promise<Response>) {
    let current = THREE
    return stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () => listOf(current),
      '/api/admin/registry/order': (init) => {
        const { ids } = JSON.parse(init?.body as string) as { ids: number[] }
        current = ids.map((id) => THREE.find((i) => i.id === id)!)
        return put(ids)
      },
    })
  }

  const noContent = () => new Response(null, { status: 204 })

  const button = (name: string) => screen.findByRole('button', { name })

  const names = async () =>
    (await rows()).map((row) => within(row).getByRole('heading').textContent)

  it('cannot move the first item up or the last one down', async () => {
    stubOrder(noContent)
    renderRoute('/admin/registry')

    expect(await button('Move Dutch oven up')).toBeDisabled()
    expect(await button('Move Dutch oven down')).toBeEnabled()
    expect(await button('Move Cheese board up')).toBeEnabled()
    expect(await button('Move Cheese board down')).toBeDisabled()
  })

  it('saves the new order and shows the refetched list', async () => {
    const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries')
    const fetchMock = stubOrder(noContent)
    renderRoute('/admin/registry')

    await userEvent.click(await button('Move Cheese board up'))

    await waitFor(async () =>
      expect(await names()).toEqual([
        'Dutch oven',
        'Cheese board',
        'Bath towels',
      ]),
    )
    expect(writes(fetchMock)).toEqual([
      ['PUT', '/api/admin/registry/order', { ids: [1, 3, 2] }],
    ])
    expect(invalidate).toHaveBeenCalledWith({ queryKey: REGISTRY_ITEMS_KEY })
  })

  it('moves an item down', async () => {
    const fetchMock = stubOrder(noContent)
    renderRoute('/admin/registry')

    await userEvent.click(await button('Move Dutch oven down'))

    await waitFor(() =>
      expect(writes(fetchMock)).toEqual([
        ['PUT', '/api/admin/registry/order', { ids: [2, 1, 3] }],
      ]),
    )
  })

  it('disables every move button while saving', async () => {
    stubOrder(() => new Promise<Response>(() => {}))
    renderRoute('/admin/registry')

    await userEvent.click(await button('Move Cheese board up'))

    for (const move of screen.getAllByRole('button', { name: /^Move / })) {
      expect(move).toBeDisabled()
    }
  })

  it("shows the server's message and refetches when saving fails", async () => {
    const fetchMock = stubOrder(() =>
      Response.json(
        { detail: 'The order must list every item exactly once.' },
        { status: 422 },
      ),
    )
    renderRoute('/admin/registry')

    await userEvent.click(await button('Move Cheese board up'))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The order must list every item exactly once.',
    )
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(
          ([url]) => url === '/api/admin/registry/items',
        ),
      ).toHaveLength(2),
    )
  })
})

describe('while a change is being saved', () => {
  const never = () => new Promise<Response>(() => {})

  // Two items, and a PATCH or DELETE on the first that never answers.
  function stubHanging() {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () => listOf([OVEN, item(4, 'Bath towels')]),
      '/api/admin/registry/items/3': never,
    })
    renderRoute('/admin/registry')
  }

  it('cannot cancel a remove that is already on its way', async () => {
    stubHanging()
    const user = userEvent.setup()

    await user.click(
      await screen.findByRole('button', { name: 'Remove Dutch oven' }),
    )
    await user.click(screen.getByRole('button', { name: 'Confirm' }))

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled(),
    )
  })

  it('cannot cancel or leave an edit that is already on its way', async () => {
    stubHanging()

    const { user, form, save } = await startEditing()
    await user.type(form.getByLabelText('Name'), ' 2')
    await save()

    await waitFor(() =>
      expect(form.getByRole('button', { name: 'Cancel' })).toBeDisabled(),
    )
    // Opening another item's form would look like cancelling too.
    expect(
      screen.getByRole('button', { name: 'Edit Bath towels' }),
    ).toBeDisabled()
  })
})

// Browsers drop focus from a button that becomes disabled; jsdom leaves it there. Do
// what a browser would, or returning to the same button would pass without any code.
function dropFocus() {
  const elsewhere = document.createElement('input')
  document.body.append(elsewhere)
  elsewhere.focus()
  elsewhere.remove()
  expect(document.body).toHaveFocus()
}

describe('keyboard focus', () => {
  // A small server: the items it lists change as the page saves. Saves answer after a tick,
  // so the buttons really are disabled in between.
  function stubServer({ failOrder = false } = {}) {
    let current = [
      item(1, 'Dutch oven'),
      item(2, 'Bath towels'),
      item(3, 'Cheese board'),
    ]
    const later = (response: Response) =>
      new Promise<Response>((resolve) => setTimeout(resolve, 20, response))
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () => listOf(current),
      '/api/admin/registry/order': (init) => {
        if (failOrder) return later(new Response(null, { status: 500 }))
        const { ids } = JSON.parse(init?.body as string) as { ids: number[] }
        current = ids.map((id) => current.find((i) => i.id === id)!)
        return later(new Response(null, { status: 204 }))
      },
      '/api/admin/registry/items/2': (init) => {
        if (init?.method === 'DELETE') {
          current = current.filter((i) => i.id !== 2)
          return later(new Response(null, { status: 204 }))
        }
        const changes = JSON.parse(init?.body as string) as Partial<AdminItem>
        current = current.map((i) => (i.id === 2 ? { ...i, ...changes } : i))
        return later(Response.json(current[1]))
      },
    })
    renderRoute('/admin/registry')
    return userEvent.setup()
  }

  const button = (name: string) => screen.findByRole('button', { name })

  const expectFocus = (name: string) =>
    waitFor(() => expect(screen.getByRole('button', { name })).toHaveFocus())

  it.each([
    ['Move Cheese board up', 'Move Cheese board up'],
    ['Move Dutch oven down', 'Move Dutch oven down'],
    // At an end the used button is disabled, so the item's other one gets it.
    ['Move Bath towels up', 'Move Bath towels down'],
    ['Move Bath towels down', 'Move Bath towels up'],
  ])('after "%s" goes to "%s"', async (used, focused) => {
    const user = stubServer()

    await user.click(await button(used))
    dropFocus()

    await expectFocus(focused)
  })

  it('returns to the move button when saving the order fails', async () => {
    const user = stubServer({ failOrder: true })

    await user.click(await button('Move Bath towels up'))
    dropFocus()

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    await expectFocus('Move Bath towels up')
  })

  it('returns to Edit after cancelling an edit', async () => {
    const user = stubServer()

    await user.click(await button('Edit Bath towels'))
    await user.click(await button('Cancel'))

    await expectFocus('Edit Bath towels')
  })

  it('returns to Remove after cancelling a remove', async () => {
    const user = stubServer()

    await user.click(await button('Remove Bath towels'))
    await user.click(await button('Cancel'))

    await expectFocus('Remove Bath towels')
  })

  it('goes to the saved item’s Edit button after an edit', async () => {
    const user = stubServer()

    await user.click(await button('Edit Bath towels'))
    await user.type(screen.getAllByLabelText('Name')[0], ' 2')
    await user.click(await button('Save'))

    await expectFocus('Edit Bath towels 2')
  })

  it('goes to Edit after saving with nothing changed', async () => {
    const user = stubServer()

    await user.click(await button('Edit Bath towels'))
    await user.click(await button('Save'))

    await expectFocus('Edit Bath towels')
  })

  it('goes to the list heading after a remove', async () => {
    const user = stubServer()

    await user.click(await button('Remove Bath towels'))
    await user.click(await button('Confirm'))

    await waitFor(() =>
      expect(screen.queryByText('Bath towels')).not.toBeInTheDocument(),
    )
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Items' })).toHaveFocus(),
    )
  })
})

describe('an edit while the list changes underneath', () => {
  // Another admin changes the oven's price and quantity; reordering refetches the list.
  async function editThenRefetch() {
    let current = [OVEN, item(4, 'Bath towels')]
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () => listOf(current),
      '/api/admin/registry/order': () => {
        current = [
          current[1],
          { ...current[0], price_cents: 40000, desired: 6 },
        ]
        return new Response(null, { status: 204 })
      },
      '/api/admin/registry/items/3': () => Response.json(current[1]),
    })
    renderRoute('/admin/registry')
    const editing = await startEditing()
    await editing.user.click(
      screen.getByRole('button', { name: 'Move Bath towels up' }),
    )
    await waitFor(async () =>
      expect((await rows())[0]).toHaveTextContent('Bath towels'),
    )
    return { ...editing, fetchMock }
  }

  const patches = (fetchMock: Fetch) =>
    writes(fetchMock).filter(([method]) => method === 'PATCH')

  it("sends only what this admin changed, not the other's old values", async () => {
    const { user, form, save, fetchMock } = await editThenRefetch()

    await user.clear(form.getByLabelText('Name'))
    await user.type(form.getByLabelText('Name'), 'Stand mixer')
    await save()

    await waitFor(() =>
      expect(patches(fetchMock)).toEqual([
        ['PATCH', '/api/admin/registry/items/3', { name: 'Stand mixer' }],
      ]),
    )
  })

  it('sends nothing when this admin changed nothing', async () => {
    const { save, fetchMock } = await editThenRefetch()

    await save()

    await waitFor(() =>
      expect(screen.queryByRole('form', { name: /^Edit/ })).toBeNull(),
    )
    expect(patches(fetchMock)).toEqual([])
  })
})

describe('a session that expires while changing an item', () => {
  // Every write answers 401, except a POST, which is refused for another reason.
  function stubExpiring() {
    let loggedIn = true
    const expired = () => {
      loggedIn = false
      return Response.json({ detail: 'Not logged in' }, { status: 401 })
    }
    stubFetch({
      '/api/admin/me': () => (loggedIn ? me() : expired()),
      '/api/admin/registry/items': (init) =>
        init?.method === 'POST'
          ? Response.json({ detail: 'Registry is full.' }, { status: 409 })
          : listOf([OVEN, item(4, 'Bath towels')]),
      '/api/admin/registry/items/3': expired,
      '/api/admin/registry/order': expired,
    })
    return renderRoute('/admin/registry')
  }

  const click = async (name: string) =>
    userEvent.click(await screen.findByRole('button', { name }))

  const atLogin = (router: ReturnType<typeof renderRoute>) =>
    waitFor(() => expect(router.state.location.pathname).toBe('/admin/login'))

  it('goes to the login page from an edit', async () => {
    const router = stubExpiring()

    const { user, form, save } = await startEditing()
    await user.type(form.getByLabelText('Name'), ' 2')
    await save()

    await atLogin(router)
  })

  it('goes to the login page from a remove', async () => {
    const router = stubExpiring()

    await click('Remove Dutch oven')
    await click('Confirm')

    await atLogin(router)
  })

  it('goes to the login page from a reorder', async () => {
    const router = stubExpiring()

    await click('Move Dutch oven down')

    await atLogin(router)
  })

  it('goes there even when an earlier add had already failed', async () => {
    const router = stubExpiring()
    const form = await addItem(VALID)
    expect(await form.findByRole('alert')).toHaveTextContent(
      'Registry is full.',
    )

    await click('Move Dutch oven down')

    await atLogin(router)
  })
})

describe('typing elsewhere while a change settles', () => {
  // Saves that answer only when told to.
  function stubHeld() {
    let release = () => {}
    let current = [OVEN, item(4, 'Bath towels')]
    const held = (apply: () => Response) =>
      new Promise<Response>((resolve) => {
        release = () => resolve(apply())
      })
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () => listOf(current),
      '/api/admin/registry/items/3': () =>
        held(() => {
          current = [current[1]]
          return new Response(null, { status: 204 })
        }),
      '/api/admin/registry/order': () =>
        held(() => {
          current = [current[1], current[0]]
          return new Response(null, { status: 204 })
        }),
    })
    renderRoute('/admin/registry')
    return { user: userEvent.setup(), release: () => release() }
  }

  async function typeInAddForm(user: ReturnType<typeof userEvent.setup>) {
    const name = (await addForm()).getByLabelText('Name')
    await user.type(name, 'Cheese')
    return name
  }

  it('keeps the focus there after a remove', async () => {
    const { user, release } = stubHeld()

    await user.click(
      await screen.findByRole('button', { name: 'Remove Dutch oven' }),
    )
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    const name = await typeInAddForm(user)
    release()

    await waitFor(() => expect(screen.queryByText('Dutch oven')).toBeNull())
    // Let the list's refetch and the focus request finish.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(name).toHaveFocus()
  })

  it('keeps the focus there after a reorder', async () => {
    const { user, release } = stubHeld()

    await user.click(
      await screen.findByRole('button', { name: 'Move Dutch oven down' }),
    )
    const name = await typeInAddForm(user)
    release()

    await waitFor(async () =>
      expect((await rows())[0]).toHaveTextContent('Bath towels'),
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(name).toHaveFocus()
  })
})

describe('focus after adding an item', () => {
  function stubAdd() {
    let release = () => {}
    let current = [OVEN]
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': (init) => {
        if (init?.method !== 'POST') return listOf(current)
        return new Promise<Response>((resolve) => {
          release = () => {
            current = [OVEN, item(4, 'Cheese board')]
            resolve(Response.json(current[1], { status: 201 }))
          }
        })
      },
    })
    renderRoute('/admin/registry')
    return () => release()
  }

  const added = () => screen.findByRole('heading', { name: 'Cheese board' })

  it("goes to the empty form's name field", async () => {
    const release = stubAdd()

    await addItem(VALID)
    release()

    await added()
    await waitFor(async () =>
      expect((await addForm()).getByLabelText('Name')).toHaveFocus(),
    )
  })

  it('stays in an edit form opened while the add was saving', async () => {
    const release = stubAdd()

    await addItem(VALID)
    const { user, form } = await startEditing()
    await user.click(form.getByLabelText('Note (optional)'))
    release()

    await added()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(form.getByLabelText('Note (optional)')).toHaveFocus()
  })
})

describe('the form while it is saving', () => {
  const never = () => new Promise<Response>(() => {})
  const LABELS = [
    'Name',
    'Note (optional)',
    'Store link',
    'Picture link (optional)',
    'Price in dollars (optional)',
    'How many',
  ]

  it('takes no typing while an add is on its way', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': (init) =>
        init?.method === 'POST' ? never() : list(),
    })
    renderRoute('/admin/registry')

    const form = await addItem(VALID)

    for (const label of LABELS) {
      await waitFor(() =>
        expect(form.getByLabelText(label)).toHaveAttribute('readonly'),
      )
    }
  })

  it('takes no typing while an edit is on its way', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () => listOf([OVEN]),
      '/api/admin/registry/items/3': never,
    })
    renderRoute('/admin/registry')

    const { user, form, save } = await startEditing()
    await user.type(form.getByLabelText('Name'), ' 2')
    await save()

    for (const label of LABELS) {
      await waitFor(() =>
        expect(form.getByLabelText(label)).toHaveAttribute('readonly'),
      )
    }
  })
})

describe('after a change fails', () => {
  const later = (response: Response) =>
    new Promise<Response>((resolve) => setTimeout(resolve, 20, response))
  const failed = () => later(new Response(null, { status: 500 }))

  // What a browser does when the focused control is disabled (see 'keyboard focus').
  function dropFocus() {
    const elsewhere = document.createElement('input')
    document.body.append(elsewhere)
    elsewhere.focus()
    elsewhere.remove()
  }

  const expectFocus = (name: string) =>
    waitFor(() => expect(screen.getByRole('button', { name })).toHaveFocus())

  // Every write fails. With `gone`, item 3 has also left the list.
  function stubFailing({ gone = false } = {}) {
    let current = [OVEN, item(4, 'Bath towels')]
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': (init) =>
        init?.method === 'POST' ? failed() : listOf(current),
      '/api/admin/registry/items/3': () => {
        if (!gone) return failed()
        current = [current[1]]
        return later(
          Response.json({ detail: 'Item not found' }, { status: 404 }),
        )
      },
    })
    renderRoute('/admin/registry')
  }

  it('returns to Add item', async () => {
    stubFailing()

    await addItem(VALID)
    dropFocus()

    await expectFocus('Add item')
  })

  it('returns to Save', async () => {
    stubFailing()

    const { user, form, save } = await startEditing()
    await user.type(form.getByLabelText('Name'), ' 2')
    await save()
    dropFocus()

    await expectFocus('Save')
  })

  it('returns to Confirm', async () => {
    stubFailing()
    const user = userEvent.setup()

    await user.click(
      await screen.findByRole('button', { name: 'Remove Dutch oven' }),
    )
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    dropFocus()

    await expectFocus('Confirm')
  })

  it('goes to the Items heading when the edited item is gone', async () => {
    stubFailing({ gone: true })

    const { user, form, save } = await startEditing()
    await user.type(form.getByLabelText('Name'), ' 2')
    await save()
    dropFocus()

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Items' })).toHaveFocus(),
    )
  })
})

describe('the remove question', () => {
  it('describes both of its buttons', async () => {
    stubItem(saved({}))
    renderRoute('/admin/registry')

    await userEvent.click(
      await screen.findByRole('button', { name: 'Remove Dutch oven' }),
    )

    for (const name of ['Confirm', 'Cancel']) {
      expect(screen.getByRole('button', { name })).toHaveAccessibleDescription(
        'Remove Dutch oven?',
      )
    }
  })
})

describe('an old error once another change succeeds', () => {
  // Bath towels can be moved; the oven has vanished by the time it is saved.
  function stubStale() {
    let current = [OVEN, item(4, 'Bath towels'), item(5, 'Cheese board')]
    let orderFails = true
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': (init) =>
        init?.method === 'POST'
          ? Response.json(item(6, 'Stand mixer'), { status: 201 })
          : listOf(current),
      '/api/admin/registry/order': () => {
        const response = new Response(null, {
          status: orderFails ? 500 : 204,
        })
        orderFails = false
        return response
      },
      '/api/admin/registry/items/3': () => {
        current = current.filter((i) => i.id !== 3)
        return Response.json({ detail: 'Item not found' }, { status: 404 })
      },
    })
    renderRoute('/admin/registry')
  }

  it('drops a failed reorder', async () => {
    stubStale()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Move Bath towels up' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't save the new order.",
    )

    await addItem(VALID)

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('drops "no longer on the registry"', async () => {
    stubStale()
    const { user, form, save } = await startEditing()
    await user.type(form.getByLabelText('Name'), ' 2')
    await save()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That item is no longer on the registry.',
    )

    await addItem(VALID)

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})

describe('cleanup and pending state', () => {
  const click = async (name: string) =>
    userEvent.click(await screen.findByRole('button', { name }))

  it('drops the cached admin answers on logout', async () => {
    const remove = vi.spyOn(QueryClient.prototype, 'removeQueries')
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': list,
      '/api/admin/logout': () => new Response(null, { status: 204 }),
    })
    const router = renderRoute('/admin/registry')

    await click('Log out')

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )
    expect(remove).toHaveBeenCalledWith({ queryKey: ['admin'] })
  })

  it('reopens an edit without the previous error', async () => {
    stubItem(() => new Response(null, { status: 500 }))
    renderRoute('/admin/registry')
    const { user, form, save } = await startEditing()
    await user.type(form.getByLabelText('Name'), ' 2')
    await save()
    expect(await form.findByRole('alert')).toBeInTheDocument()

    await user.click(form.getByRole('button', { name: 'Cancel' }))
    await click('Edit Dutch oven')

    expect(
      screen.getByRole('form', { name: 'Edit Dutch oven' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('clears a failed remove on Cancel', async () => {
    stubItem(() => new Response(null, { status: 500 }))
    renderRoute('/admin/registry')
    await click('Remove Dutch oven')
    await click('Confirm')
    expect(await screen.findByRole('alert')).toBeInTheDocument()

    await click('Cancel')

    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['an add', 'Add item'],
    ['an edit', 'Save'],
  ])('disables submit while %s is pending', async (_, submit) => {
    const never = () => new Promise<Response>(() => {})
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': (init) =>
        init?.method === 'POST' ? never() : listOf([OVEN]),
      '/api/admin/registry/items/3': never,
    })
    renderRoute('/admin/registry')

    if (submit === 'Save') {
      const { user, form, save } = await startEditing()
      await user.type(form.getByLabelText('Name'), ' 2')
      await save()
    } else {
      await addItem(VALID)
    }

    // Its label gives way to the spinner's.
    const busy = await screen.findByRole('button', { name: 'Saving…' })
    expect(busy).toHaveAttribute('aria-disabled', 'true')
    expect(screen.queryByRole('button', { name: submit })).toBeNull()
  })

  it('sends one new item when Add item is pressed twice at once', async () => {
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': (init) =>
        init?.method === 'POST' ? new Promise<Response>(() => {}) : listOf([]),
    })
    renderRoute('/admin/registry')
    const user = userEvent.setup()
    const form = await addForm()
    for (const [label, value] of Object.entries(VALID)) {
      await user.type(form.getByLabelText(label), value)
    }
    const add = form.getByRole('button', { name: 'Add item' })

    // Both before React has redrawn the button.
    act(() => {
      add.click()
      add.click()
    })

    await screen.findByRole('button', { name: 'Saving…' })
    expect(writes(fetchMock)).toHaveLength(1)
  })
})

// A registry whose list a test can change, and where a mark saves like the real one: after a
// tick, adding to the item's claimed count and its marks.
function stubRegistry(
  items: AdminItem[],
  extra: Record<
    string,
    (init?: RequestInit) => Response | Promise<Response>
  > = {},
) {
  const server = { items, nextMark: 100 }
  const later = (response: Response) =>
    new Promise<Response>((resolve) => setTimeout(resolve, 20, response))
  const marks = Object.fromEntries(
    items.map(({ id }) => [
      `/api/admin/registry/items/${id}/marks`,
      (init?: RequestInit) => {
        const { quantity } = JSON.parse(init?.body as string) as {
          quantity: number
        }
        const mark = {
          id: server.nextMark++,
          quantity,
          created_at: '2027-03-01T18:00:00Z',
        }
        server.items = server.items.map((item) =>
          item.id === id
            ? {
                ...item,
                claimed: item.claimed + quantity,
                admin_marks: [...item.admin_marks, mark],
              }
            : item,
        )
        return later(
          Response.json(
            server.items.find((item) => item.id === id),
            { status: 201 },
          ),
        )
      },
    ]),
  )
  const fetchMock = stubFetch({
    '/api/admin/me': me,
    '/api/admin/registry/items': () => listOf(server.items),
    ...marks,
    ...extra,
  })
  const router = renderRoute('/admin/registry')
  return { server, fetchMock, router, user: userEvent.setup() }
}

// What a returning window does: the list is fetched again, with focus left where it was.
function refetch() {
  act(() => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
  })
}

const named = (name: string) => screen.getByRole('button', { name })
const found = (name: string) => screen.findByRole('button', { name })
const focused = (name: string) =>
  waitFor(() => expect(named(name)).toHaveFocus())
const picker = () => screen.queryByRole('group', { name: 'How many?' })

describe('marking a gift covered', () => {
  afterEach(() => focusManager.setFocused(undefined))

  const oven = (changes: Partial<AdminItem> = {}) =>
    item(3, 'Dutch oven', { desired: 3, ...changes })

  async function open(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await found('Mark covered: Dutch oven'))
  }

  it('is offered only while some are left', async () => {
    stubRegistry([
      oven(),
      item(1, 'Bath towels', { claimed: 4 }),
      item(2, 'Cheese board', { claimed: 6, over_claimed: true }),
    ])

    expect(await found('Mark covered: Dutch oven')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Mark covered: Bath towels' }),
    ).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Mark covered: Cheese board' }),
    ).toBeNull()
  })

  it('asks how many, between one and the number left', async () => {
    const { user, fetchMock } = stubRegistry([oven({ claimed: 1 })])

    await open(user)

    expect(named('Cancel')).toHaveFocus()
    expect(picker()).toHaveTextContent('2 still needed')
    expect(named('One fewer')).toHaveAttribute('aria-disabled', 'true')
    await user.click(named('One more'))
    expect(named('One more')).toHaveAttribute('aria-disabled', 'true')
    expect(writes(fetchMock)).toEqual([])
  })

  it('just asks when only one is left', async () => {
    const { user } = stubRegistry([oven({ claimed: 2 })])

    await open(user)

    expect(screen.getByText('Mark Dutch oven as covered?')).toBeInTheDocument()
    expect(picker()).toBeNull()
  })

  it('keeps one step open on the page', async () => {
    const { user } = stubRegistry([oven(), item(1, 'Bath towels')])

    await open(user)
    await user.click(named('Remove Bath towels'))

    expect(screen.getByText('Remove Bath towels?')).toBeInTheDocument()
    expect(picker()).toBeNull()

    await user.click(named('Mark covered: Dutch oven'))

    expect(screen.queryByText('Remove Bath towels?')).toBeNull()
    expect(picker()).toBeInTheDocument()
  })

  it('sends nothing on Cancel, and goes back to the button', async () => {
    const { user, fetchMock } = stubRegistry([oven()])

    await open(user)
    await user.click(named('Cancel'))

    expect(picker()).toBeNull()
    await focused('Mark covered: Dutch oven')
    expect(writes(fetchMock)).toEqual([])
  })

  it('saves the mark, refetches both lists and shows it', async () => {
    const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries')
    const { user, fetchMock } = stubRegistry([oven()])

    await open(user)
    await user.click(named('One more'))
    await user.click(named('Mark covered'))

    expect(await screen.findByText('2 marked by you')).toBeInTheDocument()
    expect(screen.getByText('2 of 3 claimed')).toBeInTheDocument()
    expect(writes(fetchMock)).toEqual([
      ['POST', '/api/admin/registry/items/3/marks', { quantity: 2 }],
    ])
    expect(invalidate).toHaveBeenCalledWith({ queryKey: REGISTRY_ADMIN_KEY })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: REGISTRY_ITEMS_KEY })
    await focused('Mark covered: Dutch oven')
    expect(picker()).toBeNull()
  })

  it('goes to the new mark once nothing is left', async () => {
    const { user } = stubRegistry([oven({ claimed: 2 })])

    await open(user)
    await user.click(named('Mark covered'))

    await focused('Remove mark: 1 on Dutch oven')
    expect(screen.queryByText(/already covered/)).toBeNull()
  })

  it('does not change what it shows while the mark is being saved', async () => {
    const { server, user } = stubRegistry([oven()], {
      '/api/admin/registry/items/3/marks': () => new Promise(() => {}),
    })

    await open(user)
    await user.click(named('Mark covered'))
    server.items = [oven({ claimed: 3 })]
    refetch()

    expect(await screen.findByText('3 of 3 claimed')).toBeInTheDocument()
    expect(picker()).toHaveTextContent('3 still needed')
    expect(screen.queryByText(/already covered/)).toBeNull()
  })

  it('follows what is left when the list changes under it', async () => {
    const { server, user, fetchMock } = stubRegistry([oven()])

    await open(user)
    await user.click(named('One more'))
    await user.click(named('One more'))
    server.items = [oven({ claimed: 2 })]
    refetch()

    expect(
      await screen.findByText('Mark Dutch oven as covered?'),
    ).toBeInTheDocument()
    expect(picker()).toBeNull()
    // The picker went from under the focus.
    await focused('Cancel')
    await user.click(named('Mark covered'))
    expect(await screen.findByText('1 marked by you')).toBeInTheDocument()
    expect(writes(fetchMock)).toEqual([
      ['POST', '/api/admin/registry/items/3/marks', { quantity: 1 }],
    ])
  })

  it('leaves only Cancel when the list shows the gift covered', async () => {
    const { server, user } = stubRegistry([oven()])

    await open(user)
    act(() => named('Mark covered').focus())
    server.items = [oven({ claimed: 3 })]
    refetch()

    expect(
      await screen.findByText('This gift is already covered.'),
    ).toBeInTheDocument()
    expect(picker()).toBeNull()
    expect(screen.queryByRole('button', { name: /^Mark covered/ })).toBeNull()
    await focused('Cancel')
    await user.click(named('Cancel'))
    await focused('Edit Dutch oven')
  })
})

describe('a mark that cannot be saved', () => {
  afterEach(() => focusManager.setFocused(undefined))

  const MARKS = '/api/admin/registry/items/3/marks'
  const oven = (changes: Partial<AdminItem> = {}) =>
    item(3, 'Dutch oven', { desired: 3, ...changes })
  const towels = item(1, 'Bath towels')

  const refused = (status: number, detail: string) =>
    Response.json({ detail }, { status })

  // As a server would, not before the click has finished.
  const soon = () => new Promise((resolve) => setTimeout(resolve, 20))

  // Marking the oven goes as `answer` says.
  function stubFailing(
    answer: (server: { items: AdminItem[] }) => Response | Promise<Response>,
    items = [oven(), towels],
  ) {
    const stub: ReturnType<typeof stubRegistry> = stubRegistry(items, {
      [MARKS]: () => soon().then(() => answer(stub.server)),
    })
    return stub
  }

  async function markOven(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await found('Mark covered: Dutch oven'))
    await user.click(named('Mark covered'))
    dropFocus()
  }

  it('sends one mark for two clicks in one tick', async () => {
    const { user, fetchMock } = stubRegistry([oven()])
    await user.click(await found('Mark covered: Dutch oven'))

    const confirm = named('Mark covered')
    act(() => {
      fireEvent.click(confirm)
      fireEvent.click(confirm)
    })

    expect(await screen.findByText('1 marked by you')).toBeInTheDocument()
    expect(writes(fetchMock)).toHaveLength(1)
  })

  it('can neither mark again nor cancel while one is on its way', async () => {
    const { user } = stubFailing(() => new Promise<Response>(() => {}))

    await markOven(user)

    const busy = await screen.findByRole('button', { name: 'Saving…' })
    expect(busy).toHaveAttribute('aria-disabled', 'true')
    expect(named('Cancel')).toBeDisabled()
    expect(named('Mark covered: Bath towels')).toBeDisabled()
  })

  it('shows no old error after cancelling and reopening', async () => {
    const { user } = stubFailing(() => new Response(null, { status: 500 }))

    await markOven(user)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    await user.click(named('Cancel'))
    await user.click(named('Mark covered: Dutch oven'))

    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('offers what is left after "Only 1 left"', async () => {
    let first = true
    const sent: unknown[] = []
    const stub = stubRegistry([oven()], {
      [MARKS]: (init) => {
        sent.push(JSON.parse(init?.body as string))
        if (!first) return new Promise<Response>(() => {})
        first = false
        stub.server.items = [oven({ claimed: 2 })]
        return soon().then(() => refused(409, 'Only 1 left'))
      },
    })
    const { user } = stub
    await user.click(await found('Mark covered: Dutch oven'))
    await user.click(named('One more'))
    await user.click(named('Mark covered'))
    dropFocus()

    expect(await screen.findByRole('alert')).toHaveTextContent('Only 1 left')
    expect(picker()).toBeNull()
    await focused('Mark covered')
    await user.click(named('Mark covered'))
    expect(sent).toEqual([{ quantity: 2 }, { quantity: 1 }])
  })

  it('goes by the refusal when the list cannot be fetched again', async () => {
    let listFails = false
    const stub = stubRegistry([oven()], {
      '/api/admin/registry/items': () =>
        listFails
          ? new Response(null, { status: 500 })
          : listOf(stub.server.items),
      [MARKS]: () => {
        listFails = true
        return soon().then(() => refused(409, 'Only 1 left'))
      },
    })

    await markOven(stub.user)

    expect(await screen.findByText('Only 1 left')).toBeInTheDocument()
    expect(picker()).toBeNull()
  })

  it('leaves only Cancel after a refusal with none left', async () => {
    const { user } = stubFailing((server) => {
      server.items = [oven({ claimed: 3 })]
      return refused(409, 'Only 0 left')
    })

    await markOven(user)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This gift is already covered.',
    )
    expect(screen.queryByRole('button', { name: /^Mark covered/ })).toBeNull()
    await focused('Cancel')
    await user.click(named('Cancel'))
    await focused('Edit Dutch oven')
  })

  it('says so when the gift has gone', async () => {
    const { user } = stubFailing((server) => {
      server.items = [towels]
      return refused(404, 'Item not found')
    })

    await markOven(user)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That item is no longer on the registry.',
    )
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Items' })).toHaveFocus(),
    )
  })

  // Not a later mark: sending one clears the old message by itself.
  it('drops that message once another change goes through', async () => {
    const marked = item(1, 'Bath towels', {
      claimed: 1,
      admin_marks: [{ id: 9, quantity: 1, created_at: '2027-03-01T18:00:00Z' }],
    })
    const stub: ReturnType<typeof stubRegistry> = stubRegistry(
      [oven(), marked],
      {
        [MARKS]: () =>
          soon().then(() => {
            stub.server.items = [marked]
            return refused(404, 'Item not found')
          }),
        '/api/admin/registry/marks/9': () => {
          stub.server.items = [towels]
          return new Response(null, { status: 204 })
        },
      },
    )
    await markOven(stub.user)
    expect(await screen.findByRole('alert')).toBeInTheDocument()

    await stub.user.click(named('Remove mark: 1 on Bath towels'))

    await waitFor(() => expect(screen.queryByText(/marked by you/)).toBeNull())
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['the server fails', () => new Response(null, { status: 500 })],
    ['the network fails', () => Promise.reject(new TypeError('offline'))],
  ])('refetches and returns to the button when %s', async (_, answer) => {
    const { user, fetchMock } = stubFailing(answer)

    await markOven(user)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't mark it covered. Try again.",
    )
    await focused('Mark covered')
    // Once on load, once to see whether it saved, and once to refresh.
    expect(
      fetchMock.mock.calls.filter(
        ([url]) => url === '/api/admin/registry/items',
      ),
    ).toHaveLength(3)
  })

  it('keeps the error in its row when another step is opened meanwhile', async () => {
    let answer: (response: Response) => void = () => {}
    const reply = new Promise<Response>((resolve) => (answer = resolve))
    const { user } = stubFailing(() => reply)
    await markOven(user)
    await user.click(named('Remove Bath towels'))

    act(() => answer(new Response(null, { status: 500 })))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't mark it covered. Try again.",
    )
    expect(screen.getByText('Remove Bath towels?')).toBeInTheDocument()
  })

  it('leaves another open step alone when the mark is saved', async () => {
    let answer: (response: Response) => void = () => {}
    const reply = new Promise<Response>((resolve) => (answer = resolve))
    const { user } = stubFailing(() => reply)
    await markOven(user)
    await user.click(named('Remove Bath towels'))

    act(() => answer(Response.json(oven({ claimed: 1 }), { status: 201 })))

    await waitFor(() => expect(named('Mark covered: Dutch oven')).toBeEnabled())
    expect(screen.getByText('Remove Bath towels?')).toBeInTheDocument()
    expect(named('Cancel')).toHaveFocus()
  })

  it('goes to the login page when the session has expired', async () => {
    let loggedIn = true
    const stub = stubRegistry([oven()], {
      '/api/admin/me': () => (loggedIn ? me() : refused(401, 'Not logged in')),
      [MARKS]: () => {
        loggedIn = false
        return refused(401, 'Not logged in')
      },
    })
    await markOven(stub.user)

    await waitFor(() =>
      expect(stub.router.state.location.pathname).toBe('/admin/login'),
    )
  })
})

describe('removing a covered mark', () => {
  const mark = (id: number, quantity: number) => ({
    id,
    quantity,
    created_at: '2027-03-01T18:00:00Z',
  })
  const oven = (marks: ReturnType<typeof mark>[], desired = 4) =>
    item(3, 'Dutch oven', {
      desired,
      claimed: marks.reduce((total, m) => total + m.quantity, 0),
      over_claimed: marks.reduce((t, m) => t + m.quantity, 0) > desired,
      admin_marks: marks,
    })
  const towels = item(1, 'Bath towels', {
    claimed: 1,
    admin_marks: [mark(9, 1)],
  })

  const soon = () => new Promise((resolve) => setTimeout(resolve, 20))

  // DELETE on the oven's marks goes as `answer` says; `removes` takes the mark away first.
  function stubUnmark(
    items: AdminItem[],
    answer: () => Response | Promise<Response> = () =>
      new Response(null, { status: 204 }),
    removes = true,
  ) {
    const remove = (id: number) => () => {
      if (removes) {
        stub.server.items = stub.server.items.map((i) => {
          const left = i.admin_marks.filter((m) => m.id !== id)
          return left.length === i.admin_marks.length
            ? i
            : { ...i, claimed: i.claimed - 1, admin_marks: left }
        })
      }
      return soon().then(answer)
    }
    const stub: ReturnType<typeof stubRegistry> = stubRegistry(items, {
      '/api/admin/registry/marks/7': remove(7),
      '/api/admin/registry/marks/8': remove(8),
      '/api/admin/registry/marks/9': remove(9),
    })
    return stub
  }

  async function removeMark(name: string) {
    const user = userEvent.setup()
    await user.click(await found(name))
    dropFocus()
  }

  const lists = (fetchMock: Fetch) =>
    fetchMock.mock.calls.filter(([url]) => url === '/api/admin/registry/items')

  it('tells two marks of the same size apart', async () => {
    stubUnmark([oven([mark(7, 1), mark(8, 1)])])

    expect(
      await screen.findByText('1 marked by you (mark 1 of 2)'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('1 marked by you (mark 2 of 2)'),
    ).toBeInTheDocument()
    expect(named('Remove mark 1 of 2: 1 on Dutch oven')).toHaveTextContent(
      'Remove mark',
    )
    expect(named('Remove mark 2 of 2: 1 on Dutch oven')).toBeInTheDocument()
  })

  it('deletes that mark only, and goes to the one left', async () => {
    const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries')
    const { fetchMock } = stubUnmark([oven([mark(7, 1), mark(8, 1)])])

    await removeMark('Remove mark 1 of 2: 1 on Dutch oven')

    await focused('Remove mark: 1 on Dutch oven')
    expect(screen.getByText('1 marked by you')).toBeInTheDocument()
    expect(writes(fetchMock)).toEqual([
      ['DELETE', '/api/admin/registry/marks/7', undefined],
    ])
    expect(invalidate).toHaveBeenCalledWith({ queryKey: REGISTRY_ADMIN_KEY })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: REGISTRY_ITEMS_KEY })
  })

  it('goes to Mark covered after the last mark', async () => {
    stubUnmark([oven([mark(7, 1)])])

    await removeMark('Remove mark: 1 on Dutch oven')

    await focused('Mark covered: Dutch oven')
    expect(screen.queryByText(/marked by you/)).toBeNull()
  })

  it('goes to the heading when the gift is still covered', async () => {
    stubUnmark([{ ...oven([mark(7, 1)], 1), claimed: 2, over_claimed: true }])

    await removeMark('Remove mark: 1 on Dutch oven')

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Items' })).toHaveFocus(),
    )
  })

  it('sends one DELETE for two clicks in one tick', async () => {
    const { fetchMock } = stubUnmark([oven([mark(7, 1)])])
    const button = await found('Remove mark: 1 on Dutch oven')

    act(() => {
      fireEvent.click(button)
      fireEvent.click(button)
    })

    await focused('Mark covered: Dutch oven')
    expect(writes(fetchMock)).toHaveLength(1)
  })

  it('holds every mark button while one is being removed', async () => {
    const { user } = stubUnmark(
      [oven([mark(7, 1)]), towels],
      () => new Promise<Response>(() => {}),
      false,
    )
    await user.click(await found('Mark covered: Bath towels'))

    await user.click(named('Remove mark: 1 on Dutch oven'))

    await waitFor(() => expect(named('Mark covered')).toBeDisabled())
    expect(named('Mark covered: Dutch oven')).toBeDisabled()
    expect(named('Remove mark: 1 on Dutch oven')).toBeDisabled()
    expect(named('Remove mark: 1 on Bath towels')).toBeDisabled()
  })

  it('holds "Remove mark" while a mark is being saved', async () => {
    const { user } = stubRegistry([oven([mark(7, 1)])], {
      '/api/admin/registry/items/3/marks': () =>
        new Promise<Response>(() => {}),
    })
    await user.click(await found('Mark covered: Dutch oven'))

    await user.click(named('Mark covered'))

    await waitFor(() =>
      expect(named('Remove mark: 1 on Dutch oven')).toBeDisabled(),
    )
  })

  it('says nothing when the mark was already gone', async () => {
    const { fetchMock } = stubUnmark([oven([mark(7, 1)])], () =>
      Response.json({ detail: 'Mark not found' }, { status: 404 }),
    )

    await removeMark('Remove mark: 1 on Dutch oven')

    await focused('Mark covered: Dutch oven')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(lists(fetchMock)).toHaveLength(2)
  })

  it('says so and returns to the button when removing fails', async () => {
    const { fetchMock } = stubUnmark(
      [oven([mark(7, 1)])],
      () => new Response(null, { status: 500 }),
      false,
    )

    await removeMark('Remove mark: 1 on Dutch oven')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't remove the mark. Try again.",
    )
    await focused('Remove mark: 1 on Dutch oven')
    expect(lists(fetchMock)).toHaveLength(2)
  })

  it('goes to the login page when the session has expired', async () => {
    let loggedIn = true
    const refused = () =>
      Response.json({ detail: 'Not logged in' }, { status: 401 })
    const stub = stubRegistry([oven([mark(7, 1)])], {
      '/api/admin/me': () => (loggedIn ? me() : refused()),
      '/api/admin/registry/marks/7': () => {
        loggedIn = false
        return refused()
      },
    })

    await removeMark('Remove mark: 1 on Dutch oven')

    await waitFor(() =>
      expect(stub.router.state.location.pathname).toBe('/admin/login'),
    )
  })
})

describe('focus while a mark is being saved', () => {
  const oven = item(3, 'Dutch oven', { desired: 3 })
  const towels = item(1, 'Bath towels', {
    claimed: 1,
    admin_marks: [{ id: 9, quantity: 1, created_at: '2027-03-01T18:00:00Z' }],
  })

  // The oven's mark is on its way until `answer` is called.
  async function markOven() {
    let answer: (response: Response) => void = () => {}
    const reply = new Promise<Response>((resolve) => (answer = resolve))
    const stub = stubRegistry([oven, towels], {
      '/api/admin/registry/items/3/marks': () => reply,
    })
    await stub.user.click(await found('Mark covered: Dutch oven'))
    await stub.user.click(named('Mark covered'))
    dropFocus()
    return { ...stub, answer }
  }

  const saved = () => Response.json({ ...oven, claimed: 1 }, { status: 201 })
  const failed = () => new Response(null, { status: 500 })

  const settled = () =>
    waitFor(() => expect(named('Mark covered: Dutch oven')).toBeEnabled())

  it.each([
    ['Remove Bath towels', 'saved', saved],
    ['Remove Bath towels', 'refused', failed],
    ['Edit Bath towels', 'saved', saved],
  ])(
    'returns to "%s" on Cancel, and stays when the mark is %s',
    async (opener, _, response) => {
      const { user, answer } = await markOven()

      await user.click(named(opener))
      // The oven's step keeps its own Cancel while an edit is open.
      const form = screen.queryByRole('form', { name: 'Edit Bath towels' })
      await user.click(
        form
          ? within(form).getByRole('button', { name: 'Cancel' })
          : named('Cancel'),
      )

      expect(named(opener)).toHaveFocus()
      act(() => answer(response()))
      await settled()
      expect(named(opener)).toHaveFocus()
    },
  )

  it('goes back to the button when the mark fails and its step has gone', async () => {
    const { user, answer } = await markOven()
    await user.click(named('Remove Bath towels'))
    dropFocus()

    act(() => answer(failed()))

    await focused('Mark covered: Dutch oven')
  })

  it('does not wait for a mark being removed after Cancel', async () => {
    let answer: (response: Response) => void = () => {}
    const reply = new Promise<Response>((resolve) => (answer = resolve))
    const { user } = stubRegistry([oven, towels], {
      '/api/admin/registry/marks/9': () => reply,
    })
    await user.click(await found('Mark covered: Dutch oven'))
    await user.click(named('Remove mark: 1 on Bath towels'))

    await user.click(named('Cancel'))

    // "Mark covered" is off until the removal ends.
    expect(named('Edit Dutch oven')).toHaveFocus()
    act(() => answer(new Response(null, { status: 204 })))
    await settled()
    expect(named('Edit Dutch oven')).toHaveFocus()
  })
})

describe('an old failure to remove a mark', () => {
  const mark = (id: number) => ({
    id,
    quantity: 1,
    created_at: '2027-03-01T18:00:00Z',
  })
  const oven = (marks: ReturnType<typeof mark>[]) =>
    item(3, 'Dutch oven', { claimed: marks.length, admin_marks: marks })

  const soon = () => new Promise((resolve) => setTimeout(resolve, 20))
  const failed = () => soon().then(() => new Response(null, { status: 500 }))

  it('says nothing when the mark is gone after all', async () => {
    const stub: ReturnType<typeof stubRegistry> = stubRegistry(
      [oven([mark(7)])],
      {
        '/api/admin/registry/marks/7': () => {
          // Saved, but the answer was lost.
          stub.server.items = [oven([])]
          return failed()
        },
      },
    )

    await stub.user.click(await found('Remove mark: 1 on Dutch oven'))

    await waitFor(() => expect(screen.queryByText(/marked by you/)).toBeNull())
    await waitFor(() => expect(named('Mark covered: Dutch oven')).toBeEnabled())
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('goes once a later change is saved', async () => {
    const { user } = stubRegistry([oven([mark(7)])], {
      '/api/admin/registry/marks/7': failed,
    })
    await user.click(await found('Remove mark: 1 on Dutch oven'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't remove the mark. Try again.",
    )

    await user.click(named('Mark covered: Dutch oven'))
    await user.click(named('Mark covered'))

    expect(
      await screen.findByText('1 marked by you (mark 2 of 2)'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('a mark saved when the list cannot be fetched again', () => {
  const MARKS = '/api/admin/registry/items/3/marks'
  const before = item(3, 'Dutch oven', { desired: 1 })
  const after = {
    ...before,
    claimed: 1,
    admin_marks: [{ id: 100, quantity: 1, created_at: '2027-03-01T18:00:00Z' }],
  }
  const soon = () => new Promise((resolve) => setTimeout(resolve, 20))
  const saved = () => soon().then(() => Response.json(after, { status: 201 }))
  const failed = () => new Response(null, { status: 500 })

  async function markOven(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await found('Mark covered: Dutch oven'))
    await user.click(named('Mark covered'))
  }

  it('shows the mark from the answer', async () => {
    let lists = 0
    const { user } = stubRegistry([before], {
      '/api/admin/registry/items': () =>
        lists++ === 0 ? listOf([before]) : failed(),
      [MARKS]: saved,
    })

    await markOven(user)

    expect(await screen.findByText('1 marked by you')).toBeInTheDocument()
    expect(screen.getByText('1 of 1 claimed')).toBeInTheDocument()
  })

  it('keeps it when an older fetch was still on its way', async () => {
    let lists = 0
    const { user } = stubRegistry([before], {
      // The first load, a fetch that never answers, and then failures.
      '/api/admin/registry/items': () => {
        lists += 1
        if (lists === 1) return listOf([before])
        return lists === 2 ? new Promise<Response>(() => {}) : failed()
      },
      [MARKS]: saved,
    })
    await user.click(await found('Mark covered: Dutch oven'))
    refetch()

    await user.click(named('Mark covered'))

    expect(await screen.findByText('1 marked by you')).toBeInTheDocument()
  })

  it('holds the step still while the list is fetched', async () => {
    let lists = 0
    const { user } = stubRegistry([before], {
      '/api/admin/registry/items': () =>
        lists++ === 0 ? listOf([before]) : new Promise<Response>(() => {}),
      [MARKS]: saved,
    })

    await markOven(user)

    expect(await screen.findByText('1 marked by you')).toBeInTheDocument()
    expect(screen.getByText('Mark Dutch oven as covered?')).toBeInTheDocument()
    expect(screen.queryByText(/already covered/)).toBeNull()
  })
})

describe('a refusal when the list is not fetched again', () => {
  afterEach(() => onlineManager.setOnline(true))

  it('goes by the refusal until a newer list arrives', async () => {
    const before = item(3, 'Dutch oven', { desired: 3 })
    const stub: ReturnType<typeof stubRegistry> = stubRegistry([before], {
      '/api/admin/registry/items/3/marks': () =>
        new Promise<Response>((resolve) =>
          setTimeout(() => {
            // The connection drops with the answer, so the refetch waits.
            onlineManager.setOnline(false)
            resolve(Response.json({ detail: 'Only 1 left' }, { status: 409 }))
          }, 20),
        ),
    })
    await stub.user.click(await found('Mark covered: Dutch oven'))
    await stub.user.click(named('Mark covered'))

    expect(await screen.findByRole('alert')).toHaveTextContent('Only 1 left')
    expect(picker()).toBeNull()

    stub.server.items = [{ ...before, claimed: 1 }]
    act(() => onlineManager.setOnline(true))
    refetch()

    expect(await screen.findByText('1 of 3 claimed')).toBeInTheDocument()
    expect(picker()).toHaveTextContent('2 still needed')
  })
})

describe('a refusal that leaves none, after the last one', () => {
  it('is a new element, so it is announced', async () => {
    const before = item(3, 'Dutch oven', { desired: 1 })
    const stub: ReturnType<typeof stubRegistry> = stubRegistry([before], {
      '/api/admin/registry/items/3/marks': () =>
        new Promise<Response>((resolve) =>
          setTimeout(() => {
            stub.server.items = [{ ...before, claimed: 1 }]
            resolve(Response.json({ detail: 'Only 0 left' }, { status: 409 }))
          }, 20),
        ),
    })
    await stub.user.click(await found('Mark covered: Dutch oven'))
    const question = screen.getByText('Mark Dutch oven as covered?')

    await stub.user.click(named('Mark covered'))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('This gift is already covered.')
    // Screen readers can miss role="alert" added to a paragraph already there.
    expect(alert).not.toBe(question)
  })
})

describe('saving a mark offline', () => {
  afterEach(() => onlineManager.setOnline(true))

  const marked = item(3, 'Dutch oven', {
    claimed: 1,
    admin_marks: [{ id: 7, quantity: 1, created_at: '2027-03-01T18:00:00Z' }],
  })
  const offline = () => Promise.reject(new TypeError('offline'))

  // Queued instead, it would be sent later, after the admin had moved on.
  it('tries a mark at once and says it failed', async () => {
    const { user, fetchMock } = stubRegistry([marked], {
      '/api/admin/registry/items/3/marks': offline,
    })
    await user.click(await found('Mark covered: Dutch oven'))
    act(() => onlineManager.setOnline(false))

    await user.click(named('Mark covered'))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't mark it covered. Try again.",
    )
    expect(writes(fetchMock)).toHaveLength(1)
  })

  it('tries a removal at once and says it failed', async () => {
    const { user, fetchMock } = stubRegistry([marked], {
      '/api/admin/registry/marks/7': offline,
    })
    const remove = await found('Remove mark: 1 on Dutch oven')
    act(() => onlineManager.setOnline(false))

    await user.click(remove)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't remove the mark. Try again.",
    )
    expect(writes(fetchMock)).toHaveLength(1)
  })
})

describe('focus while a save has not been reported finished', () => {
  const mark = {
    id: 100,
    quantity: 1,
    created_at: '2027-03-01T18:00:00Z',
  }

  // Holds each save back after the page's own callbacks, so the page draws while its
  // buttons are still off. A focus request must wait for them.
  async function holdSaves(items: AdminItem[], extra = {}) {
    const mount = vi.spyOn(QueryClient.prototype, 'mount')
    const stub = stubRegistry(items, extra)
    await screen.findByRole('list', { name: 'Registry items' })
    const client = mount.mock.contexts[0] as QueryClient
    let release = () => {}
    const reached = vi.fn()
    client.getMutationCache().config.onSettled = () => {
      reached()
      return new Promise<void>((resolve) => (release = resolve))
    }
    const finish = async () => {
      await waitFor(() => expect(reached).toHaveBeenCalled())
      // Long enough for the page to draw.
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
      act(() => release())
    }
    return { ...stub, finish }
  }

  it('waits for a mark', async () => {
    const { user, finish } = await holdSaves([item(3, 'Dutch oven')])
    await user.click(named('Mark covered: Dutch oven'))
    await user.click(named('Mark covered'))
    dropFocus()

    await finish()

    await focused('Mark covered: Dutch oven')
  })

  it('waits for a removal', async () => {
    const items = [item(3, 'Dutch oven', { claimed: 1, admin_marks: [mark] })]
    const { user, finish } = await holdSaves(items, {
      '/api/admin/registry/marks/100': () =>
        new Response(null, { status: 204 }),
    })
    // The list still has the mark, so its button is the one to go back to.
    await user.click(named('Remove mark: 1 on Dutch oven'))
    dropFocus()

    await finish()

    await focused('Remove mark: 1 on Dutch oven')
  })
})

describe('a save whose answer is lost', () => {
  const lost = () => Promise.reject(new TypeError('Failed to fetch'))
  const UNSURE = "We couldn't tell if that saved. Check before trying again."
  const ITEMS = '/api/admin/registry/items'
  const MARKS = '/api/admin/registry/items/3/marks'
  const added = item(9, 'Dutch oven', {
    store_url: 'https://store.example.com/dutch-oven',
  })

  it('counts a new item that turns out to be there as saved', async () => {
    let current: AdminItem[] = []
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      [ITEMS]: (init) => {
        if (init?.method !== 'POST') return listOf(current)
        current = [added]
        return lost()
      },
    })
    renderRoute('/admin/registry')

    await addItem(VALID)

    expect(await rows()).toHaveLength(1)
    await waitFor(async () =>
      expect((await addForm()).getByLabelText('Name')).toHaveValue(''),
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(writes(fetchMock)).toHaveLength(1)
  })

  it('says a new item failed when the list does not have it', async () => {
    stubFetch({
      '/api/admin/me': me,
      [ITEMS]: (init) => (init?.method === 'POST' ? lost() : listOf([])),
    })
    renderRoute('/admin/registry')

    const form = await addItem(VALID)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't save the item. Try again.",
    )
    expect(form.getByLabelText('Name')).toHaveValue('Dutch oven')
  })

  it('says it cannot tell when the list cannot be read either', async () => {
    let down = false
    stubFetch({
      '/api/admin/me': me,
      [ITEMS]: (init) => {
        if (init?.method === 'POST') down = true
        return down ? lost() : listOf([])
      },
    })
    renderRoute('/admin/registry')

    await addItem(VALID)

    expect(await screen.findByText(UNSURE)).toBeInTheDocument()
  })

  it('counts a mark that turns out to be there as saved', async () => {
    let current = item(3, 'Dutch oven', { desired: 1 })
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      [ITEMS]: () => listOf([current]),
      [MARKS]: () => {
        current = {
          ...current,
          claimed: 1,
          admin_marks: [{ id: 5, quantity: 1, created_at: 'x' }],
        }
        return lost()
      },
    })
    renderRoute('/admin/registry')
    const user = userEvent.setup()

    await user.click(
      await screen.findByRole('button', { name: 'Mark covered: Dutch oven' }),
    )
    await user.click(screen.getByRole('button', { name: 'Mark covered' }))

    expect(await screen.findByText('1 marked by you')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByRole('group', { name: /Mark covered/ })).toBeNull(),
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(writes(fetchMock)).toHaveLength(1)
  })
})

describe('buttons and fields while a request is out', () => {
  const never = () => new Promise<Response>(() => {})

  it('keeps focus and holds the fields while an item saves', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': (init) =>
        init?.method === 'POST' ? never() : listOf([]),
    })
    renderRoute('/admin/registry')

    const form = await addItem(VALID)

    const busy = await form.findByRole('button', { name: 'Saving…' })
    expect(busy).toHaveFocus()
    const name = form.getByLabelText('Name')
    expect(name).toHaveAttribute('aria-disabled', 'true')
    await userEvent.type(name, ' and more')
    expect(name).toHaveValue('Dutch oven')
  })

  it('shows a spinner while an item is removed', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () => listOf([item(3, 'Dutch oven')]),
      '/api/admin/registry/items/3': never,
    })
    renderRoute('/admin/registry')
    const user = userEvent.setup()

    await user.click(
      await screen.findByRole('button', { name: 'Remove Dutch oven' }),
    )
    await user.click(screen.getByRole('button', { name: 'Confirm' }))

    const busy = await screen.findByRole('button', { name: 'Removing…' })
    expect(busy).toHaveFocus()
  })
})

describe('gift fields that are too long', () => {
  it('keeps everything pasted, says it is too long and sends nothing', async () => {
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () => listOf([]),
    })
    renderRoute('/admin/registry')
    const user = userEvent.setup()
    const form = await addForm()
    const values = {
      Name: 'n'.repeat(201),
      'Note (optional)': 'x'.repeat(1001),
      'Store link': `https://store.example.com/${'a'.repeat(2000)}`,
    }
    for (const [label, value] of Object.entries(values)) {
      await user.click(form.getByLabelText(label))
      await user.paste(value)
    }

    await user.click(form.getByRole('button', { name: 'Add item' }))

    for (const [label, value] of Object.entries(values)) {
      expect(form.getByLabelText(label)).toHaveValue(value)
    }
    expect(form.getAllByRole('alert').map((note) => note.textContent)).toEqual([
      'Use 200 characters or fewer.',
      'Use 1,000 characters or fewer.',
      'Use a link of 2,000 characters or fewer.',
    ])
    expect(writes(fetchMock)).toEqual([])
  })
})

describe('removed gifts', () => {
  const gone = item(5, 'Old kettle', {
    claimed: 1,
    claimers: [
      {
        claim_id: 9,
        household_id: 2,
        display_name: 'The Doe Family',
        quantity: 1,
        created_at: '2027-01-01T00:00:00Z',
      },
    ],
  })

  it('lists them apart, with who they are from', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () =>
        Response.json({
          revealed: true,
          reveal_at: '2027-01-01T00:00:00Z',
          items: [],
          removed: [gone],
        }),
    })
    renderRoute('/admin/registry')

    const removed = within(
      await screen.findByRole('list', { name: 'Removed gifts' }),
    )

    expect(removed.getByRole('heading', { name: 'Old kettle' })).toBeVisible()
    expect(removed.getByText('1 of 4 claimed')).toBeInTheDocument()
    expect(removed.getByText('The Doe Family')).toBeInTheDocument()
    expect(removed.queryByRole('button')).toBeNull()
  })

  it('accounts for what an admin marked covered', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/registry/items': () =>
        Response.json({
          revealed: false,
          reveal_at: '2099-01-01T00:00:00Z',
          items: [],
          removed: [
            {
              ...gone,
              claimed: 3,
              claimers: undefined,
              admin_marks: [
                { id: 1, quantity: 2, created_at: '2027-01-01T00:00:00Z' },
              ],
            },
          ],
        }),
    })
    renderRoute('/admin/registry')

    expect(await screen.findByText('2 marked by you')).toBeInTheDocument()
  })
})
