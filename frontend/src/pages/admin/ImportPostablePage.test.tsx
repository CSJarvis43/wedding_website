import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  person,
  postablePlan,
  rowPlan,
  value,
} from '../../test/postableFixtures'
import { renderRoute } from '../../test/renderRoute'
import { stubFetch } from '../../test/stubFetch'

const me = () => Response.json({ email: 'admin@example.com' })
const PREVIEW_URL = '/api/admin/imports/postable/preview?format=csv'
const PREVIEW_XLSX_URL = '/api/admin/imports/postable/preview?format=xlsx'

const noAddress = {
  proposed: null,
  existing: null,
  same: false,
  errors: [],
}

const plans = [
  rowPlan(2),
  rowPlan(3, {
    names_together: 'Richard Roe',
    match: {
      kind: 'names_together',
      household_id: 9,
      candidates: [],
      message: null,
    },
    household: { id: 9, display_name: 'Richard Roe' },
    people: [],
  }),
  rowPlan(4, {
    names_together: 'Mary Major',
    match: {
      kind: 'last_name',
      household_id: 12,
      candidates: [],
      message: null,
    },
    household: { id: 12, display_name: 'Mary Major' },
    default_action: 'skip',
  }),
  rowPlan(5, {
    names_together: 'Sam Smith',
    match: {
      kind: 'ambiguous',
      household_id: null,
      candidates: [
        { id: 20, display_name: 'Smith Family' },
        { id: 21, display_name: 'Smith & Jones' },
      ],
      message: 'A guest name fits more than one household.',
    },
    household: null,
    people: [],
    flags: ['A guest name fits more than one household.'],
    default_action: 'skip',
  }),
  rowPlan(6, {
    names_together: 'Pat Poe',
    match: {
      kind: 'conflict',
      household_id: null,
      candidates: [
        { id: 30, display_name: 'Poe Household' },
        { id: 31, display_name: 'Pat Roe' },
      ],
      message: 'The two people match guests in different households.',
    },
    household: null,
    people: [],
    default_action: 'skip',
  }),
  rowPlan(7, {
    names_together: 'Nobody Known',
    match: { kind: 'none', household_id: null, candidates: [], message: null },
    household: null,
    people: [],
    flags: ['No household matched'],
    default_action: 'skip',
  }),
  rowPlan(8, {
    names_together: 'Ann Bad-Phone',
    household: { id: 40, display_name: 'Ann Bad-Phone' },
    people: [
      person({
        first_name: 'Ann',
        last_name: 'Bad-Phone',
        guest_id: 41,
        phone: value({
          errors: [{ field: 'phone', message: 'must be a valid phone number' }],
        }),
      }),
    ],
    flags: ["Some values won't be imported: phone for person 1"],
  }),
  rowPlan(9, {
    names_together: 'Already Done',
    household: { id: 50, display_name: 'Already Done' },
    address: noAddress,
    people: [],
    flags: ['Nothing to import'],
    default_action: 'skip',
  }),
]

const plan = postablePlan(plans)

function csvFile(name = 'postable.csv') {
  return new File(['First Name,Last Name\n'], name, { type: 'text/csv' })
}

async function choose(file: File) {
  const user = userEvent.setup()
  await user.upload(await screen.findByLabelText(/spreadsheet/i), file)
  await user.click(screen.getByRole('button', { name: 'Preview' }))
  return user
}

function panel(name: RegExp | string) {
  return screen.getByRole('region', { name })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ImportPostablePage: upload and preview', () => {
  it('needs an admin: a 401 sends the visitor to the login page', async () => {
    stubFetch({
      '/api/admin/me': () => new Response(null, { status: 401 }),
    })
    renderRoute('/admin/import/postable')

    expect(
      await screen.findByRole('heading', { name: /log in/i }),
    ).toBeInTheDocument()
  })

  it('keeps Preview disabled until a file is chosen', async () => {
    stubFetch({ '/api/admin/me': me })
    renderRoute('/admin/import/postable')

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Import Postable addresses',
      }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled()
  })

  it('posts the file to the preview endpoint, with its format', async () => {
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      [PREVIEW_URL]: () => Response.json(plan),
      [PREVIEW_XLSX_URL]: () => Response.json(plan),
    })
    renderRoute('/admin/import/postable')
    const file = csvFile()

    await choose(file)

    await screen.findByRole('list', { name: 'Summary' })
    const [, init] = fetchMock.mock.calls.find(([url]) => url === PREVIEW_URL)!
    expect(init?.body).toBe(file)
    expect(init?.method).toBe('POST')
  })

  it('uses format=xlsx for an Excel file', async () => {
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      [PREVIEW_XLSX_URL]: () => Response.json(plan),
    })
    renderRoute('/admin/import/postable')

    await choose(new File(['x'], 'postable.xlsx'))

    await screen.findByRole('list', { name: 'Summary' })
    expect(fetchMock.mock.calls.map(([url]) => url)).toContain(PREVIEW_XLSX_URL)
  })

  it('shows the summary counts', async () => {
    stubFetch({ '/api/admin/me': me, [PREVIEW_URL]: () => Response.json(plan) })
    renderRoute('/admin/import/postable')

    await choose(csvFile())

    const summary = await screen.findByRole('list', { name: 'Summary' })
    expect(within(summary).getByText('8 rows')).toBeInTheDocument()
    expect(
      within(summary).getByText('5 matched to a household'),
    ).toBeInTheDocument()
    expect(within(summary).getByText('4 rows to check')).toBeInTheDocument()
  })

  it.each([
    [413, 'The file is larger than 1 MB.'],
    [422, 'Missing columns: Postal Code.'],
  ])('shows the message from a %i', async (status, detail) => {
    stubFetch({
      '/api/admin/me': me,
      [PREVIEW_URL]: () => Response.json({ detail }, { status }),
    })
    renderRoute('/admin/import/postable')

    await choose(csvFile())

    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
    expect(screen.queryByRole('list', { name: 'Summary' })).toBeNull()
  })

  it('sends a 401 from the preview to the login page', async () => {
    stubFetch({
      '/api/admin/me': me,
      [PREVIEW_URL]: () => new Response(null, { status: 401 }),
    })
    renderRoute('/admin/import/postable')

    await choose(csvFile())

    expect(
      await screen.findByRole('heading', { name: /log in/i }),
    ).toBeInTheDocument()
  })
})

describe('ImportPostablePage: rows', () => {
  async function renderPreview() {
    stubFetch({ '/api/admin/me': me, [PREVIEW_URL]: () => Response.json(plan) })
    renderRoute('/admin/import/postable')
    await choose(csvFile())
    await screen.findByRole('list', { name: 'Summary' })
  }

  it('shows each row with its number, names, household and proposed address', async () => {
    await renderPreview()

    const first = panel('Row 2 Jane and John Doe')
    expect(within(first).getByText('Jane & John Doe')).toBeInTheDocument()
    expect(within(first).getByText('123 Example St')).toBeInTheDocument()
    expect(within(first).getByText(/Berthoud, CO 80513/)).toBeInTheDocument()
    expect(within(first).getByText('jane@example.com')).toBeInTheDocument()
    expect(within(first).getByText('+12025550100')).toBeInTheDocument()
  })

  it.each([
    ['Row 2 Jane and John Doe', 'Matched by guest name'],
    ['Row 3 Richard Roe', 'Matched by Names Together'],
    ['Row 4 Mary Major', 'Matched by last name only: check it'],
    ['Row 5 Sam Smith', 'Several households could match'],
    ['Row 6 Pat Poe', 'Several households could match'],
    ['Row 7 Nobody Known', 'No match'],
  ])('says in words how %s matched', async (name, words) => {
    await renderPreview()

    expect(within(panel(name)).getByText(words)).toBeInTheDocument()
  })

  it('names the candidate households of an ambiguous or conflicting row', async () => {
    await renderPreview()

    const ambiguous = panel('Row 5 Sam Smith')
    expect(within(ambiguous).getByText(/Smith Family/)).toBeInTheDocument()
    expect(within(ambiguous).getByText(/Smith & Jones/)).toBeInTheDocument()
    const conflict = panel('Row 6 Pat Poe')
    expect(within(conflict).getByText(/Poe Household/)).toBeInTheDocument()
    expect(within(conflict).getByText(/Pat Roe/)).toBeInTheDocument()
  })

  it('shows a row-level flag from the server', async () => {
    await renderPreview()

    expect(
      within(panel('Row 7 Nobody Known')).getByText('No household matched'),
    ).toBeInTheDocument()
  })

  it("shows a bad phone's error and that it won't be imported, with the row still on", async () => {
    await renderPreview()

    const row = panel('Row 8 Ann Bad-Phone')
    expect(
      within(row).getByText(/Phone must be a valid phone number/),
    ).toBeInTheDocument()
    expect(
      within(row).getByText("This phone won't be imported."),
    ).toBeInTheDocument()
    expect(
      within(row).getByRole('checkbox', { name: 'Import this row' }),
    ).toBeChecked()
    // The proposed address of this row is still shown, and is still importable.
    expect(within(row).getByText('123 Example St')).toBeInTheDocument()
  })

  it('starts rows on or off as the server suggested', async () => {
    await renderPreview()

    expect(
      within(panel('Row 2 Jane and John Doe')).getByRole('checkbox', {
        name: 'Import this row',
      }),
    ).toBeChecked()
    expect(
      within(panel('Row 4 Mary Major')).getByRole('checkbox', {
        name: 'Import this row',
      }),
    ).not.toBeChecked()
  })

  it('disables "Import this row" with the reason when nothing valid is left', async () => {
    await renderPreview()

    const row = panel('Row 9 Already Done')
    const box = within(row).getByRole('checkbox', { name: 'Import this row' })
    expect(box).toBeDisabled()
    expect(box).toHaveAccessibleDescription(
      'Nothing valid is left to import in this row.',
    )
    const noHousehold = within(panel('Row 7 Nobody Known')).getByRole(
      'checkbox',
      { name: 'Import this row' },
    )
    expect(noHousehold).toBeDisabled()
    expect(noHousehold).toHaveAccessibleDescription(
      'Choose a household to import this row.',
    )
  })

  it('shows the message from a failed preview instead of rows', async () => {
    stubFetch({
      '/api/admin/me': me,
      [PREVIEW_URL]: () => new Response('oops', { status: 500 }),
    })
    renderRoute('/admin/import/postable')

    await choose(csvFile())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't preview the file. Try again.",
    )
  })
})
