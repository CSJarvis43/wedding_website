import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderRoute } from '../../test/renderRoute'
import { stubFetch } from '../../test/stubFetch'

const me = () => Response.json({ email: 'admin@example.com' })
const PREVIEW_URL = '/api/admin/imports/guests/preview?format=csv'

const rows = [
  {
    row: 2,
    household: 'The Doe Family',
    first_name: 'Jane',
    last_name: 'Doe',
    nickname: '',
    plus_ones: '1',
    maybe: '',
  },
  {
    row: 3,
    household: 'The Doe Family',
    first_name: 'John',
    last_name: 'Doe',
    nickname: 'Johnny',
    plus_ones: '',
    maybe: '',
  },
  {
    row: 4,
    household: 'Richard Roe',
    first_name: 'Richard',
    last_name: 'Roe',
    nickname: '',
    plus_ones: '3',
    maybe: '',
  },
  {
    row: 5,
    household: 'Mary Major',
    first_name: 'Mary',
    last_name: 'Major',
    nickname: '',
    plus_ones: '',
    maybe: '',
  },
]

const plan = {
  households: [
    {
      id: null,
      name: 'The Doe Family',
      status: 'new',
      plus_one_allowance: 1,
      note: null,
      guests: [
        {
          first_name: 'Jane',
          last_name: 'Doe',
          nickname: null,
          status: 'new',
          maybe: false,
        },
        {
          first_name: 'John',
          last_name: 'Doe',
          nickname: 'Johnny',
          status: 'new',
          maybe: false,
        },
      ],
    },
    {
      id: 7,
      name: 'Richard Roe',
      status: 'existing',
      plus_one_allowance: 1,
      note: 'Plus-ones stays at 1. The file says 3.',
      guests: [
        {
          first_name: 'Richard',
          last_name: 'Roe',
          nickname: null,
          status: 'existing',
          maybe: false,
        },
      ],
    },
    {
      id: 8,
      name: 'Mary Major',
      status: 'existing',
      plus_one_allowance: 0,
      note: null,
      guests: [
        {
          first_name: 'Mary',
          last_name: 'Major',
          nickname: null,
          status: 'new',
          maybe: false,
        },
      ],
    },
  ],
  flagged: [{ row: 6, message: 'Household is missing.' }],
  rows,
  counts: {
    new_households: 1,
    existing_households: 2,
    new_guests: 3,
    new_maybe_guests: 0,
    existing_guests: 1,
    flagged_rows: 1,
  },
}

const nothingNew = {
  households: [plan.households[1]],
  flagged: [],
  rows: [rows[2]],
  counts: {
    new_households: 0,
    existing_households: 1,
    new_guests: 0,
    new_maybe_guests: 0,
    existing_guests: 1,
    flagged_rows: 0,
  },
}

function csvFile(name = 'guests.csv') {
  return new File(['Household,First name,Last name\n'], name, {
    type: 'text/csv',
  })
}

async function choose(file: File) {
  const user = userEvent.setup()
  await user.upload(await screen.findByLabelText(/spreadsheet/i), file)
  await user.click(screen.getByRole('button', { name: 'Preview' }))
  return user
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ImportGuestsPage', () => {
  it('offers both templates for download', async () => {
    stubFetch({ '/api/admin/me': me })
    renderRoute('/admin/import')

    expect(
      await screen.findByRole('link', { name: /CSV template/i }),
    ).toHaveAttribute('href', '/api/admin/imports/guests/template.csv')
    expect(
      screen.getByRole('link', { name: /Excel template/i }),
    ).toHaveAttribute('href', '/api/admin/imports/guests/template.xlsx')
    expect(
      screen.getByRole('heading', { level: 1, name: 'Import guest list' }),
    ).toBeInTheDocument()
  })

  it('keeps Preview disabled until a file is chosen', async () => {
    stubFetch({ '/api/admin/me': me })
    renderRoute('/admin/import')

    expect(
      await screen.findByRole('button', { name: 'Preview' }),
    ).toBeDisabled()
  })

  it('uploads the file and shows what would be created', async () => {
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      [PREVIEW_URL]: () => Response.json(plan),
    })
    renderRoute('/admin/import')
    const file = csvFile()

    await choose(file)

    const summary = await screen.findByRole('list', { name: 'Summary' })
    expect(within(summary).getByText('1 new household')).toBeInTheDocument()
    expect(within(summary).getByText('3 new guests')).toBeInTheDocument()
    expect(
      within(summary).getByText('1 guest already on the list'),
    ).toBeInTheDocument()
    expect(within(summary).getByText('1 row to fix')).toBeInTheDocument()

    const [, init] = fetchMock.mock.calls.find(([url]) => url === PREVIEW_URL)!
    expect(init?.body).toBe(file)

    const toCreate = screen.getByRole('table', { name: 'To add' })
    const doe = within(toCreate).getByRole('row', { name: /The Doe Family/ })
    expect(within(doe).getByText('New household')).toBeInTheDocument()
    expect(within(doe).getByText(/Jane Doe/)).toBeInTheDocument()
    expect(within(doe).getByText(/John “Johnny” Doe/)).toBeInTheDocument()
    const major = within(toCreate).getByRole('row', { name: /Mary Major/ })
    expect(within(major).getByText('Adds to existing')).toBeInTheDocument()
    expect(
      within(toCreate).queryByRole('row', { name: /Richard Roe/ }),
    ).not.toBeInTheDocument()

    const there = screen.getByRole('table', { name: 'Already on the list' })
    const roe = within(there).getByRole('row', { name: /Richard Roe/ })
    expect(within(roe).getByRole('listitem')).toHaveTextContent('Richard Roe')
    expect(
      within(roe).getByText('Plus-ones stays at 1. The file says 3.'),
    ).toBeInTheDocument()

    const toFix = screen.getByRole('table', { name: 'Rows to fix' })
    const flagged = within(toFix).getByRole('row', { name: /6/ })
    expect(
      within(flagged).getByText('Household is missing.'),
    ).toBeInTheDocument()

    expect(
      screen.getByRole('button', { name: 'Add 1 household and 3 guests' }),
    ).toBeEnabled()
  })

  it.each([
    [413, 'The file is larger than 1 MB.'],
    [422, 'Missing columns: Last name.'],
  ])('shows the message from a %i', async (status, detail) => {
    stubFetch({
      '/api/admin/me': me,
      [PREVIEW_URL]: () => Response.json({ detail }, { status }),
    })
    renderRoute('/admin/import')

    await choose(csvFile())

    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
    expect(
      screen.queryByRole('list', { name: 'Summary' }),
    ).not.toBeInTheDocument()
  })

  it('shows a general message when the preview fails without one', async () => {
    stubFetch({
      '/api/admin/me': me,
      [PREVIEW_URL]: () => new Response('oops', { status: 500 }),
    })
    renderRoute('/admin/import')

    await choose(csvFile())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't preview the file. Try again.",
    )
  })

  it('has nothing to confirm when everything is already there', async () => {
    stubFetch({
      '/api/admin/me': me,
      [PREVIEW_URL]: () => Response.json(nothingNew),
    })
    renderRoute('/admin/import')

    await choose(csvFile())

    expect(
      await screen.findByText(
        'Everything in this file is already on the list.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'To add' })).toBeNull()
    expect(screen.getByRole('button', { name: /^Add/ })).toBeDisabled()
  })

  it('clears the preview when another file is chosen', async () => {
    stubFetch({
      '/api/admin/me': me,
      [PREVIEW_URL]: () => Response.json(plan),
    })
    renderRoute('/admin/import')
    const user = await choose(csvFile())
    await screen.findByRole('list', { name: 'Summary' })

    await user.upload(screen.getByLabelText(/spreadsheet/i), csvFile('b.csv'))

    expect(screen.queryByRole('list', { name: 'Summary' })).toBeNull()
  })

  it('is linked from the household list', async () => {
    stubFetch({
      '/api/admin/me': me,
      '/api/admin/households': () => Response.json([]),
    })
    renderRoute('/admin')

    expect(
      await screen.findByRole('link', { name: 'Import guest list' }),
    ).toHaveAttribute('href', '/admin/import')
  })

  it('confirms with the valid rows and says what was created', async () => {
    let households = [] as {
      id: number
      display_name: string
      guest_count: number
      has_address: boolean
    }[]
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      '/api/admin/households': () => Response.json(households),
      [PREVIEW_URL]: () => Response.json(plan),
      '/api/admin/imports/guests': () => {
        households = [
          {
            id: 1,
            display_name: 'The Doe Family',
            guest_count: 2,
            has_address: false,
          },
        ]
        return Response.json({
          households_created: 1,
          guests_created: 3,
          maybe_guests_created: 0,
        })
      },
    })
    renderRoute('/admin/import')
    const user = await choose(csvFile())

    await user.click(
      await screen.findByRole('button', {
        name: 'Add 1 household and 3 guests',
      }),
    )

    expect(
      await screen.findByText('Added 1 household and 3 guests.'),
    ).toBeInTheDocument()
    const [, init] = fetchMock.mock.calls.find(
      ([url]) => url === '/api/admin/imports/guests',
    )!
    expect(init?.method).toBe('POST')
    expect(JSON.parse(init?.body as string)).toEqual({ rows })
    expect(screen.queryByRole('list', { name: 'Summary' })).toBeNull()

    await user.click(screen.getByRole('link', { name: 'Back to households' }))
    expect(
      await screen.findByRole('row', { name: /The Doe Family/ }),
    ).toBeInTheDocument()
  })

  it('keeps the preview and shows the message when confirming fails', async () => {
    stubFetch({
      '/api/admin/me': me,
      [PREVIEW_URL]: () => Response.json(plan),
      '/api/admin/imports/guests': () =>
        Response.json(
          { detail: 'Nothing was imported. Row 2: Household is missing.' },
          { status: 422 },
        ),
    })
    renderRoute('/admin/import')
    const user = await choose(csvFile())

    await user.click(
      await screen.findByRole('button', {
        name: 'Add 1 household and 3 guests',
      }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Nothing was imported. Row 2: Household is missing.',
    )
    expect(screen.getByRole('list', { name: 'Summary' })).toBeInTheDocument()
  })

  it('clears an earlier confirm result when previewing again', async () => {
    stubFetch({
      '/api/admin/me': me,
      [PREVIEW_URL]: () => Response.json(plan),
      '/api/admin/imports/guests': () =>
        Response.json({
          households_created: 1,
          guests_created: 3,
          maybe_guests_created: 0,
        }),
    })
    renderRoute('/admin/import')
    const user = await choose(csvFile())
    await user.click(
      await screen.findByRole('button', {
        name: 'Add 1 household and 3 guests',
      }),
    )
    await screen.findByText('Added 1 household and 3 guests.')

    await user.click(screen.getByRole('button', { name: 'Preview' }))

    await screen.findByRole('list', { name: 'Summary' })
    expect(screen.queryByText('Added 1 household and 3 guests.')).toBeNull()
  })

  it('clears an earlier confirm error when previewing again', async () => {
    stubFetch({
      '/api/admin/me': me,
      [PREVIEW_URL]: () => Response.json(plan),
      '/api/admin/imports/guests': () =>
        Response.json({ detail: 'Nothing was imported.' }, { status: 422 }),
    })
    renderRoute('/admin/import')
    const user = await choose(csvFile())
    await user.click(
      await screen.findByRole('button', {
        name: 'Add 1 household and 3 guests',
      }),
    )
    await screen.findByRole('alert')

    await user.click(screen.getByRole('button', { name: 'Preview' }))

    await screen.findByRole('list', { name: 'Summary' })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('ImportGuestsPage: back link', () => {
  it('sits above the title, inside the page', async () => {
    stubFetch({ '/api/admin/me': me })
    renderRoute('/admin/import')

    const title = await screen.findByRole('heading', {
      level: 1,
      name: 'Import guest list',
    })
    const back = within(screen.getByRole('main')).getByRole('link', {
      name: 'Households',
    })
    expect(back).toHaveAttribute('href', '/admin')
    expect(back.compareDocumentPosition(title)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })
})

describe('after an import', () => {
  it('reads an already opened household again', async () => {
    const HOUSEHOLD = '/api/admin/households/7'
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      [HOUSEHOLD]: () =>
        Response.json({
          id: 7,
          display_name: 'Richard Roe',
          plus_one_allowance: 1,
          guests: [],
          address: null,
          address_submitted_at: null,
          links: { address: 'https://example.com/h/fake-token-000000000011' },
        }),
      [`${HOUSEHOLD}/history?limit=50`]: () =>
        Response.json({ entries: [], next_before: null }),
      [PREVIEW_URL]: () => Response.json(plan),
      '/api/admin/imports/guests': () =>
        Response.json({
          households_created: 1,
          guests_created: 3,
          maybe_guests_created: 0,
        }),
    })
    const reads = () =>
      fetchMock.mock.calls.filter(([url]) => url === HOUSEHOLD).length
    const router = renderRoute('/admin/households/7')
    await screen.findByRole('heading', { name: 'Richard Roe' })
    await router.navigate('/admin/import')
    const user = await choose(csvFile())
    expect(reads()).toBe(1)

    await user.click(
      await screen.findByRole('button', {
        name: 'Add 1 household and 3 guests',
      }),
    )

    await waitFor(() => expect(reads()).toBe(2))
  })

  const guest = (first_name: string, maybe: boolean) => ({
    first_name,
    last_name: 'Doe',
    nickname: null,
    status: 'new',
    maybe,
  })
  const withGuests = (guests: ReturnType<typeof guest>[]) => ({
    ...plan,
    households: [{ ...plan.households[0], guests }],
    flagged: [],
    counts: {
      new_households: 1,
      existing_households: 0,
      new_guests: guests.filter((g) => !g.maybe).length,
      new_maybe_guests: guests.filter((g) => g.maybe).length,
      existing_guests: 0,
      flagged_rows: 0,
    },
  })

  it.each([
    {
      guests: [guest('Jane', false), guest('John', true)],
      button: 'Add 1 household, 1 guest and 1 maybe',
    },
    {
      guests: [guest('John', true)],
      button: 'Add 1 household, 0 guests and 1 maybe',
    },
  ])('counts maybes apart: $button', async ({ guests, button }) => {
    stubFetch({
      '/api/admin/me': me,
      [PREVIEW_URL]: () => Response.json(withGuests(guests)),
    })
    renderRoute('/admin/import')
    await choose(csvFile())

    expect(await screen.findByRole('button', { name: button })).toBeEnabled()
    const summary = screen.getByRole('list', { name: 'Summary' })
    expect(within(summary).getByText('1 maybe')).toBeInTheDocument()
    expect(screen.getByText('John Doe (maybe)')).toBeInTheDocument()
  })

  it('counts the maybes it added apart', async () => {
    stubFetch({
      '/api/admin/me': me,
      [PREVIEW_URL]: () => Response.json(plan),
      '/api/admin/imports/guests': () =>
        Response.json({
          households_created: 1,
          guests_created: 2,
          maybe_guests_created: 1,
        }),
    })
    renderRoute('/admin/import')
    const user = await choose(csvFile())

    await user.click(
      await screen.findByRole('button', {
        name: 'Add 1 household and 3 guests',
      }),
    )

    expect(
      await screen.findByText('Added 1 household, 2 guests and 1 maybe.'),
    ).toBeInTheDocument()
  })
})
