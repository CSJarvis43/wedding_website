import { act, screen, waitFor, within } from '@testing-library/react'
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

const households = [
  {
    id: 7,
    display_name: 'Jane & John Doe',
    guest_count: 2,
    maybe_count: 0,
    has_address: false,
  },
  {
    id: 9,
    display_name: 'Richard Roe',
    guest_count: 1,
    maybe_count: 0,
    has_address: false,
  },
  {
    id: 40,
    display_name: 'Ann Bad-Phone',
    guest_count: 1,
    maybe_count: 0,
    has_address: true,
  },
  {
    id: 60,
    display_name: 'Lee Example',
    guest_count: 3,
    maybe_count: 0,
    has_address: false,
  },
]
const HOUSEHOLDS_URL = '/api/admin/households'
const RESOLVE_URL = '/api/admin/imports/postable/resolve'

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
    stubFetch({
      '/api/admin/me': me,
      [HOUSEHOLDS_URL]: () => Response.json(households),
      [PREVIEW_URL]: () => Response.json(plan),
    })
    renderRoute('/admin/import/postable')
    await choose(csvFile())
    await screen.findByRole('list', { name: 'Summary' })
  }

  it('shows each row with its number, names, household and proposed address', async () => {
    await renderPreview()

    const first = panel('Row 2 Jane and John Doe')
    expect(
      within(first).getByRole('combobox', { name: 'Household' }),
    ).toHaveDisplayValue('Jane & John Doe, 2 guests')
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

  it('gives a flagged row an icon, without announcing it', async () => {
    await renderPreview()

    const list = within(panel('Row 7 Nobody Known'))
      .getByText('No household matched')
      .closest('ul')!
    const note = list.parentElement!.parentElement!
    expect(note.querySelector(':scope > svg')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
    expect(note).not.toHaveAttribute('role')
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

  it('says so, with nothing to review, when the file has no rows', async () => {
    stubFetch({
      '/api/admin/me': me,
      [HOUSEHOLDS_URL]: () => Response.json(households),
      [PREVIEW_URL]: () => Response.json(postablePlan([])),
    })
    renderRoute('/admin/import/postable')

    await choose(csvFile())

    expect(
      await screen.findByText('This file has no rows to import.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Summary' })).toBeNull()
    expect(
      screen.queryByRole('button', { name: /^Import \d+ rows?$/ }),
    ).toBeNull()
    expect(screen.queryByText(/Nothing will change yet/)).toBeNull()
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

describe('ImportPostablePage: changing or skipping a row', () => {
  const resolved = rowPlan(7, {
    names_together: 'Nobody Known',
    match: {
      kind: 'chosen',
      household_id: 60,
      candidates: [],
      message: null,
    },
    household: { id: 60, display_name: 'Lee Example' },
    address: {
      proposed: {
        line1: '123 Example St',
        line2: '',
        city: 'Berthoud',
        state: 'CO',
        zip: '80513',
      },
      existing: null,
      same: false,
      errors: [],
    },
    people: [
      person({
        first_name: 'Lee',
        last_name: 'Example',
        guest_id: null,
        note: "Not found in this household. Their email and phone won't be saved",
      }),
    ],
  })

  async function open(handlers: Record<string, () => Response> = {}) {
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      [HOUSEHOLDS_URL]: () => Response.json(households),
      [PREVIEW_URL]: () => Response.json(plan),
      ...handlers,
    })
    renderRoute('/admin/import/postable')
    const user = await choose(csvFile())
    await screen.findByRole('list', { name: 'Summary' })
    return { user, fetchMock }
  }

  it('lists every household, with "Choose a household" first when none is suggested', async () => {
    await open()

    const select = await within(panel('Row 7 Nobody Known')).findByRole(
      'combobox',
      { name: 'Household' },
    )
    await within(select).findByRole('option', { name: 'Lee Example, 3 guests' })
    const options = within(select)
      .getAllByRole('option')
      .map((o) => o.textContent)
    expect(options).toEqual([
      'Choose a household',
      'Jane & John Doe, 2 guests',
      'Richard Roe, 1 guest',
      'Ann Bad-Phone, 1 guest',
      'Lee Example, 3 guests',
    ])
    expect(select).toHaveDisplayValue('Choose a household')
    const suggested = within(panel('Row 2 Jane and John Doe')).getByRole(
      'combobox',
      { name: 'Household' },
    )
    expect(
      within(suggested).queryByRole('option', { name: 'Choose a household' }),
    ).toBeNull()
  })

  it('posts the row and the chosen household to resolve, then shows the new household', async () => {
    const { user, fetchMock } = await open({
      [RESOLVE_URL]: () => Response.json(resolved),
    })
    const row = panel('Row 7 Nobody Known')
    const select = await within(row).findByRole('option', {
      name: 'Lee Example, 3 guests',
    })

    await user.selectOptions(
      within(row).getByRole('combobox', { name: 'Household' }),
      select,
    )

    expect(
      await within(row).findByText(/Not found in this household/),
    ).toBeInTheDocument()
    expect(
      within(row).getByRole('combobox', { name: 'Household' }),
    ).toHaveDisplayValue('Lee Example, 3 guests')
    expect(within(row).getByText('Household chosen by you')).toBeInTheDocument()
    const [, init] = fetchMock.mock.calls.find(([url]) => url === RESOLVE_URL)!
    expect(JSON.parse(init?.body as string)).toEqual({
      row: plans[5].source,
      household_id: 60,
    })
  })

  it('keeps the old choice and says so when resolve fails', async () => {
    const { user } = await open({
      [RESOLVE_URL]: () =>
        Response.json(
          { detail: "That household wasn't found." },
          { status: 404 },
        ),
    })
    const row = panel('Row 2 Jane and John Doe')
    await within(row).findByRole('option', { name: 'Richard Roe, 1 guest' })

    await user.selectOptions(
      within(row).getByRole('combobox', { name: 'Household' }),
      'Richard Roe, 1 guest',
    )

    expect(await within(row).findByRole('alert')).toHaveTextContent(
      "That household wasn't found.",
    )
    expect(
      within(row).getByRole('combobox', { name: 'Household' }),
    ).toHaveDisplayValue('Jane & John Doe, 2 guests')
    expect(
      within(row).getByRole('checkbox', { name: 'Import this row' }),
    ).toBeChecked()
  })

  it('unticking "Import this row" skips it, and ticking brings it back', async () => {
    const { user } = await open()
    const box = within(panel('Row 2 Jane and John Doe')).getByRole('checkbox', {
      name: 'Import this row',
    })

    await user.click(box)
    expect(box).not.toBeChecked()
    await user.click(box)
    expect(box).toBeChecked()
  })
})

describe('ImportPostablePage: picking new or existing values', () => {
  const onFile = {
    line1: '9 Old Example Rd',
    line2: '',
    city: 'Loveland',
    state: 'CO',
    zip: '80537',
  }
  const differing = rowPlan(2, {
    display_name: {
      postable: 'Jane and John Doe',
      differs: true,
      errors: [],
    },
    address: {
      proposed: {
        line1: '123 Example St',
        line2: '',
        city: 'Berthoud',
        state: 'CO',
        zip: '80513',
      },
      existing: onFile,
      same: false,
      errors: [],
    },
    people: [
      person({
        email: value({
          proposed: 'new@example.com',
          existing: 'old@example.com',
        }),
        phone: value({ proposed: '+12025550100', existing: null }),
      }),
      person({
        slot: 2,
        first_name: 'John',
        last_name: 'Doe',
        guest_id: 12,
        email: value({
          proposed: 'same@example.com',
          existing: 'same@example.com',
          same: true,
        }),
        phone: value({ proposed: '+12025550111', existing: '+12025550199' }),
      }),
    ],
  })
  const sameAddress = rowPlan(3, {
    names_together: 'Richard Roe',
    household: { id: 9, display_name: 'Richard Roe' },
    address: {
      proposed: { ...onFile },
      existing: { ...onFile },
      same: true,
      errors: [],
    },
    people: [],
  })

  async function open() {
    stubFetch({
      '/api/admin/me': me,
      [HOUSEHOLDS_URL]: () => Response.json(households),
      [PREVIEW_URL]: () =>
        Response.json(postablePlan([differing, sameAddress])),
    })
    renderRoute('/admin/import/postable')
    const user = await choose(csvFile())
    await screen.findByRole('list', { name: 'Summary' })
    return user
  }

  it('offers "Use the new address" only when a different address is on file, unticked, showing both', async () => {
    const user = await open()
    const row = panel('Row 2 Jane and John Doe')

    const box = within(row).getByRole('checkbox', {
      name: 'Use the new address',
    })
    expect(box).not.toBeChecked()
    expect(within(row).getByText('9 Old Example Rd')).toBeInTheDocument()
    expect(within(row).getByText('123 Example St')).toBeInTheDocument()
    expect(box).toHaveAccessibleDescription(/9 Old Example Rd.*123 Example St/)

    await user.click(box)
    expect(box).toBeChecked()
    expect(
      within(panel('Row 3 Richard Roe')).queryByRole('checkbox', {
        name: 'Use the new address',
      }),
    ).toBeNull()
  })

  it('says when the address is the same as on file', async () => {
    await open()

    expect(
      within(panel('Row 3 Richard Roe')).getByText(
        'Same as the address on file',
      ),
    ).toBeInTheDocument()
  })

  it('offers "Use new email" and "Use new phone" per guest, only when both values exist and differ', async () => {
    const user = await open()
    const row = panel('Row 2 Jane and John Doe')

    const email = within(row).getByRole('checkbox', {
      name: 'Use new email for Jane Doe',
    })
    expect(email).not.toBeChecked()
    expect(email).toHaveAccessibleDescription(
      /old@example.com.*new@example.com/,
    )
    // Jane's phone has nothing on file, so it is filled without a tick.
    expect(
      within(row).queryByRole('checkbox', {
        name: 'Use new phone for Jane Doe',
      }),
    ).toBeNull()
    // John's email is the same; his phone differs.
    expect(
      within(row).queryByRole('checkbox', {
        name: 'Use new email for John Doe',
      }),
    ).toBeNull()
    expect(within(row).getByText('Same as on file')).toBeInTheDocument()
    const phone = within(row).getByRole('checkbox', {
      name: 'Use new phone for John Doe',
    })

    await user.click(email)
    await user.click(phone)
    expect(email).toBeChecked()
    expect(phone).toBeChecked()
  })

  it('offers "Use Postable\'s name" only when Names Together differs, showing both', async () => {
    const user = await open()
    const row = panel('Row 2 Jane and John Doe')

    const box = within(row).getByRole('checkbox', {
      name: "Use Postable's name",
    })
    expect(box).not.toBeChecked()
    expect(box).toHaveAccessibleDescription(
      /Jane & John Doe.*Jane and John Doe/,
    )
    await user.click(box)
    expect(box).toBeChecked()
    expect(
      within(panel('Row 3 Richard Roe')).queryByRole('checkbox', {
        name: "Use Postable's name",
      }),
    ).toBeNull()
  })

  it("does not offer Postable's name when it has errors, and says why", async () => {
    const bad = rowPlan(4, {
      display_name: {
        postable: 'x',
        differs: true,
        errors: ["contains characters that aren't allowed"],
      },
    })
    stubFetch({
      '/api/admin/me': me,
      [HOUSEHOLDS_URL]: () => Response.json(households),
      [PREVIEW_URL]: () => Response.json(postablePlan([bad])),
    })
    renderRoute('/admin/import/postable')
    await choose(csvFile())

    const row = await screen.findByRole('region', { name: /Row 4/ })
    expect(
      within(row).queryByRole('checkbox', { name: "Use Postable's name" }),
    ).toBeNull()
    expect(
      within(row).getByText(/contains characters that aren't allowed/),
    ).toBeInTheDocument()
  })
})

describe('ImportPostablePage: picking a value in a skipped row', () => {
  const skipped = rowPlan(2, {
    default_action: 'skip',
    display_name: {
      postable: 'Jane and John Doe',
      differs: true,
      errors: [],
    },
  })

  it('ticks "Import this row", and unticking the pick leaves it', async () => {
    stubFetch({
      '/api/admin/me': me,
      [HOUSEHOLDS_URL]: () => Response.json(households),
      [PREVIEW_URL]: () => Response.json(postablePlan([skipped])),
    })
    renderRoute('/admin/import/postable')
    const user = await choose(csvFile())
    const include = await screen.findByRole('checkbox', {
      name: 'Import this row',
    })
    expect(include).not.toBeChecked()
    const useName = screen.getByRole('checkbox', {
      name: "Use Postable's name",
    })

    await user.click(useName)
    expect(include).toBeChecked()

    await user.click(include)
    await user.click(useName)
    expect(include).not.toBeChecked()
  })
})

describe('ImportPostablePage: confirming', () => {
  const CONFIRM_URL = '/api/admin/imports/postable'
  const janeRow = rowPlan(2, {
    household: { id: 7, display_name: 'Jane & John Doe' },
  })
  const secondForSeven = rowPlan(3, {
    names_together: 'Jane Doe again',
    household: { id: 7, display_name: 'Jane & John Doe' },
  })
  const roeRow = rowPlan(4, {
    names_together: 'Richard Roe',
    household: { id: 9, display_name: 'Richard Roe' },
    display_name: { postable: 'Richard Roe', differs: true, errors: [] },
    address: {
      proposed: {
        line1: '5 Example Ave',
        line2: '',
        city: 'Loveland',
        state: 'CO',
        zip: '80537',
      },
      existing: {
        line1: '9 Old Example Rd',
        line2: '',
        city: 'Loveland',
        state: 'CO',
        zip: '80537',
      },
      same: false,
      errors: [],
    },
    people: [
      person({
        first_name: 'Richard',
        last_name: 'Roe',
        guest_id: 91,
        email: value({
          proposed: 'richard@example.com',
          existing: 'old@example.com',
        }),
        phone: value({ errors: [{ field: 'phone', message: 'is bad' }] }),
      }),
    ],
  })
  const skippedRow = rowPlan(5, {
    household: { id: 40, display_name: 'Ann Bad-Phone' },
    default_action: 'skip',
  })

  async function open(
    rows: ReturnType<typeof rowPlan>[],
    confirm: () => Response = () =>
      Response.json({
        addresses_saved: 2,
        names_changed: 0,
        contacts_saved: 3,
        rows_applied: 2,
      }),
  ) {
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      [HOUSEHOLDS_URL]: () => Response.json(households),
      [PREVIEW_URL]: () => Response.json(postablePlan(rows)),
      [CONFIRM_URL]: confirm,
    })
    renderRoute('/admin/import/postable')
    const user = await choose(csvFile())
    await screen.findByRole('list', { name: 'Summary' })
    return { user, fetchMock }
  }

  const confirmButton = (name: string | RegExp = /^Import \d+ rows?$/) =>
    screen.getByRole('button', { name })

  it('flags two applied rows for one household, and disables Confirm until one is skipped', async () => {
    const { user } = await open([janeRow, secondForSeven, roeRow])

    expect(
      within(panel(/Row 2/)).getByText('Same household as row 3'),
    ).toBeInTheDocument()
    expect(
      within(panel(/Row 3/)).getByText('Same household as row 2'),
    ).toBeInTheDocument()
    expect(confirmButton()).toBeDisabled()
    expect(confirmButton()).toHaveAccessibleDescription(
      /Two rows are for the same household/,
    )

    await user.click(
      within(panel(/Row 3/)).getByRole('checkbox', { name: 'Import this row' }),
    )
    await user.click(
      within(panel(/Row 4/)).getByRole('checkbox', {
        name: 'Use the new address',
      }),
    )

    expect(screen.queryByText('Same household as row 3')).toBeNull()
    expect(confirmButton('Import 2 rows')).toBeEnabled()
  })

  it('clears the flag when one row is moved to another household', async () => {
    const resolved = rowPlan(3, {
      household: { id: 40, display_name: 'Ann Bad-Phone' },
      match: {
        kind: 'chosen',
        household_id: 40,
        candidates: [],
        message: null,
      },
    })
    stubFetch({
      '/api/admin/me': me,
      [HOUSEHOLDS_URL]: () => Response.json(households),
      [PREVIEW_URL]: () =>
        Response.json(postablePlan([janeRow, secondForSeven])),
      [RESOLVE_URL]: () => Response.json(resolved),
    })
    renderRoute('/admin/import/postable')
    const user = await choose(csvFile())
    const row = await screen.findByRole('region', { name: /Row 3/ })
    await within(row).findByRole('option', { name: 'Ann Bad-Phone, 1 guest' })

    await user.selectOptions(
      within(row).getByRole('combobox', { name: 'Household' }),
      'Ann Bad-Phone, 1 guest',
    )

    await waitFor(() =>
      expect(screen.queryByText('Same household as row 2')).toBeNull(),
    )
    expect(confirmButton('Import 2 rows')).toBeEnabled()
  })

  it('has Confirm disabled while nothing is applied', async () => {
    await open([skippedRow])

    expect(screen.getByRole('button', { name: 'Import 0 rows' })).toBeDisabled()
  })

  it('posts only the applied rows, in the ConfirmRow shape, with nothing else', async () => {
    const { user, fetchMock } = await open([janeRow, skippedRow, roeRow])
    const roe = panel(/Row 4/)
    await user.click(
      within(roe).getByRole('checkbox', {
        name: 'Use new email for Richard Roe',
      }),
    )
    await user.click(
      within(roe).getByRole('checkbox', { name: "Use Postable's name" }),
    )

    await user.click(confirmButton('Import 2 rows'))

    await screen.findByRole('status')
    const [, init] = fetchMock.mock.calls.find(([url]) => url === CONFIRM_URL)!
    expect(init?.method).toBe('POST')
    expect(JSON.parse(init?.body as string)).toEqual({
      rows: [
        {
          row: 2,
          household_id: 7,
          address: {
            line1: '123 Example St',
            line2: '',
            city: 'Berthoud',
            state: 'CO',
            zip: '80513',
            country: '',
          },
          use_new_address: false,
          use_postable_name: false,
          names_together: '',
          people: [
            {
              guest_id: 11,
              email: 'jane@example.com',
              phone: '+12025550100',
              use_new_email: false,
              use_new_phone: false,
              seen_email: null,
              seen_phone: null,
            },
          ],
          seen_address: null,
          seen_name: 'Jane & John Doe',
        },
        {
          row: 4,
          household_id: 9,
          address: null,
          use_new_address: false,
          use_postable_name: true,
          names_together: 'Richard Roe',
          people: [
            {
              guest_id: 91,
              email: 'richard@example.com',
              phone: null,
              use_new_email: true,
              use_new_phone: false,
              seen_email: 'old@example.com',
              seen_phone: null,
            },
          ],
          seen_address: {
            line1: '9 Old Example Rd',
            line2: '',
            city: 'Loveland',
            state: 'CO',
            zip: '80537',
          },
          seen_name: 'Richard Roe',
        },
      ],
    })
    expect(String(init?.body)).not.toContain('source')
    expect(init?.body).not.toBeInstanceOf(File)
  })

  it('says what was updated, links back, refreshes the household list and clears the review', async () => {
    const { user, fetchMock } = await open([janeRow, roeRow])
    const householdFetches = () =>
      fetchMock.mock.calls.filter(([url]) => url === HOUSEHOLDS_URL).length
    const before = householdFetches()
    await user.click(
      within(panel(/Row 4/)).getByRole('checkbox', {
        name: 'Use the new address',
      }),
    )

    await user.click(confirmButton('Import 2 rows'))

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Updated 2 addresses and 3 guests.',
    )
    expect(
      screen.getByRole('link', { name: 'Back to households' }),
    ).toHaveAttribute('href', '/admin')
    expect(screen.queryByRole('list', { name: 'Summary' })).toBeNull()
    await waitFor(() => expect(householdFetches()).toBeGreaterThan(before))
  })

  it('mentions household names that changed', async () => {
    await open([janeRow], () =>
      Response.json({
        addresses_saved: 1,
        names_changed: 1,
        contacts_saved: 1,
        rows_applied: 1,
      }),
    )

    await userEvent.setup().click(confirmButton('Import 1 row'))

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Updated 1 address, 1 household name and 1 guest.',
    )
  })

  it("shows the server's message on a 422 and keeps every choice", async () => {
    const { user } = await open([janeRow, roeRow], () =>
      Response.json(
        { detail: 'Nothing was imported. Row 2: address zip is required.' },
        { status: 422 },
      ),
    )
    const roe = panel(/Row 4/)
    await user.click(
      within(roe).getByRole('checkbox', { name: 'Use the new address' }),
    )

    await user.click(confirmButton('Import 2 rows'))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Nothing was imported. Row 2: address zip is required.',
    )
    expect(
      within(panel(/Row 4/)).getByRole('checkbox', {
        name: 'Use the new address',
      }),
    ).toBeChecked()
    expect(confirmButton('Import 2 rows')).toBeEnabled()
  })

  it('disables the button while the request runs', async () => {
    let finish: (r: Response) => void = () => {}
    const pending = new Promise<Response>((resolve) => {
      finish = resolve
    })
    const { user } = await open([janeRow], () => pending as unknown as Response)

    await user.click(confirmButton('Import 1 row'))

    expect(confirmButton('Importing…')).toHaveAttribute('aria-disabled', 'true')
    finish(
      Response.json({
        addresses_saved: 1,
        names_changed: 0,
        contacts_saved: 0,
        rows_applied: 1,
      }),
    )
    await screen.findByRole('status')
  })

  it('sends a 401 on confirm to the login page', async () => {
    const { user } = await open(
      [janeRow],
      () => new Response(null, { status: 401 }),
    )

    await user.click(confirmButton('Import 1 row'))

    expect(
      await screen.findByRole('heading', { name: /log in/i }),
    ).toBeInTheDocument()
  })
})

function deferred() {
  let release: (r: Response) => void = () => {}
  const promise = new Promise<Response>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

describe('ImportPostablePage: a household change that is still loading', () => {
  const CONFIRM_URL = '/api/admin/imports/postable'
  const moved = rowPlan(2, {
    household: { id: 40, display_name: 'Ann Bad-Phone' },
    match: { kind: 'chosen', household_id: 40, candidates: [], message: null },
  })

  async function chooseAnn(user: ReturnType<typeof userEvent.setup>) {
    const row = panel(/Row 2/)
    await within(row).findByRole('option', { name: 'Ann Bad-Phone, 1 guest' })
    await user.selectOptions(
      within(row).getByRole('combobox', { name: 'Household' }),
      'Ann Bad-Phone, 1 guest',
    )
  }

  it('disables Import with a reason until the details arrive, then imports the new household', async () => {
    const resolve = deferred()
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      [HOUSEHOLDS_URL]: () => Response.json(households),
      [PREVIEW_URL]: () => Response.json(postablePlan([rowPlan(2)])),
      [RESOLVE_URL]: () => resolve.promise,
      [CONFIRM_URL]: () =>
        Response.json({
          addresses_saved: 1,
          names_changed: 0,
          contacts_saved: 0,
          rows_applied: 1,
        }),
    })
    renderRoute('/admin/import/postable')
    const user = await choose(csvFile())
    await screen.findByRole('list', { name: 'Summary' })

    await chooseAnn(user)

    const button = screen.getByRole('button', { name: /^Import \d+ rows?$/ })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(/Waiting for household details/)

    resolve.release(Response.json(moved))
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /^Import \d+ rows?$/ }),
      ).toBeEnabled(),
    )
    await user.click(screen.getByRole('button', { name: 'Import 1 row' }))
    await screen.findByRole('status')
    const [, init] = fetchMock.mock.calls.find(([url]) => url === CONFIRM_URL)!
    expect(JSON.parse(init?.body as string).rows[0].household_id).toBe(40)
  })

  const confirmed = () =>
    Response.json({
      addresses_saved: 1,
      names_changed: 0,
      contacts_saved: 0,
      rows_applied: 1,
    })
  const notFound = () =>
    Response.json({ detail: "That household wasn't found." }, { status: 404 })

  async function openRows(
    rows: ReturnType<typeof rowPlan>[],
    resolve: (init?: RequestInit) => Response | Promise<Response>,
  ) {
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      [HOUSEHOLDS_URL]: () => Response.json(households),
      [PREVIEW_URL]: () => Response.json(postablePlan(rows)),
      [RESOLVE_URL]: resolve,
      [CONFIRM_URL]: confirmed,
    })
    renderRoute('/admin/import/postable')
    const user = await choose(csvFile())
    await screen.findByRole('list', { name: 'Summary' })
    return { user, fetchMock }
  }

  const householdSelect = (row: RegExp = /Row 2/) =>
    within(panel(row)).getByRole('combobox', { name: 'Household' })
  const importButton = () =>
    screen.getByRole('button', { name: /^Import \d+ rows?$/ })

  // jsdom keeps focus on a disabled element, so being enabled is asserted on its own.
  function expectHeldSelect(value: string) {
    const select = householdSelect()
    expect(select).toBeEnabled()
    expect(select).toHaveFocus()
    expect(select).toHaveDisplayValue(value)
  }

  it('keeps the dropdown enabled, focused and on the chosen household until the answer', async () => {
    const resolve = deferred()
    const { user } = await openRows([rowPlan(2)], () => resolve.promise)

    await chooseAnn(user)

    expectHeldSelect('Ann Bad-Phone, 1 guest')
    resolve.release(Response.json(moved))
    await waitFor(() => expect(importButton()).toBeEnabled())
    expectHeldSelect('Ann Bad-Phone, 1 guest')
  })

  it('goes back to the planned household, still focused, when the lookup fails', async () => {
    const resolve = deferred()
    const { user, fetchMock } = await openRows(
      [rowPlan(2)],
      () => resolve.promise,
    )

    await chooseAnn(user)
    expectHeldSelect('Ann Bad-Phone, 1 guest')
    resolve.release(notFound())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "That household wasn't found.",
    )
    expectHeldSelect('Jane & John Doe, 2 guests')
    await user.click(importButton())
    await screen.findByRole('status')
    const [, init] = fetchMock.mock.calls.find(([url]) => url === CONFIRM_URL)!
    expect(JSON.parse(init?.body as string).rows[0].household_id).toBe(7)
  })

  it('does not let "Choose a household" be picked again', async () => {
    await openRows([plans[5]], notFound)

    expect(
      within(householdSelect(/Row 7/)).getByRole('option', {
        name: 'Choose a household',
      }),
    ).toBeDisabled()
  })

  it("keeps the row's checkboxes reachable but unchangeable until the answer", async () => {
    // A row that offers every tick: a new name, a new address and a new email.
    const everyTick = (
      household: number,
      row = 2,
      overrides: Partial<ReturnType<typeof rowPlan>> = {},
    ) =>
      rowPlan(row, {
        household: { id: household, display_name: 'Jane & John Doe' },
        display_name: {
          postable: 'Jane and John Doe',
          differs: true,
          errors: [],
        },
        address: {
          ...rowPlan(row).address,
          existing: {
            line1: '9 Old Example Rd',
            line2: '',
            city: 'Loveland',
            state: 'CO',
            zip: '80537',
          },
        },
        people: [
          person({
            email: value({
              proposed: 'new@example.com',
              existing: 'old@example.com',
            }),
          }),
        ],
        ...overrides,
      })
    const boxNames = [
      "Use Postable's name",
      'Use the new address',
      'Use new email for Jane Doe',
      'Import this row',
    ]
    const boxes = (row: RegExp) =>
      boxNames.map((name) => within(panel(row)).getByRole('checkbox', { name }))
    const resolve = deferred()
    const { user } = await openRows(
      [everyTick(7), everyTick(9, 3)],
      () => resolve.promise,
    )

    await chooseAnn(user)

    for (const box of boxes(/Row 2/)) {
      expect(box).toHaveAttribute('aria-disabled', 'true')
      expect(box).not.toBeDisabled()
    }
    for (const box of boxes(/Row 3/)) {
      expect(box).not.toHaveAttribute('aria-disabled')
    }
    expect(householdSelect()).toBeEnabled()
    expect(
      within(panel(/Row 2/)).getByText('Looking up household…'),
    ).toBeInTheDocument()
    expect(screen.getAllByText('Looking up household…')).toHaveLength(1)

    // Tab stays in this row, and neither mouse nor keyboard changes a tick.
    const ticks = () =>
      boxes(/Row 2/).map((box) => (box as HTMLInputElement).checked)
    const before = [false, false, false, true]
    await user.tab()
    expect(boxes(/Row 2/)[0]).toHaveFocus()
    await user.keyboard(' ')
    expect(ticks()).toEqual(before)
    for (const box of boxes(/Row 2/)) await user.click(box)
    await user.click(within(panel(/Row 2/)).getByText('Use the new address'))
    expect(ticks()).toEqual(before)

    resolve.release(Response.json(everyTick(40, 2, { default_action: 'skip' })))

    await waitFor(() =>
      expect(screen.queryByText('Looking up household…')).toBeNull(),
    )
    for (const box of boxes(/Row 2/)) {
      expect(box).not.toHaveAttribute('aria-disabled')
    }
    expect(ticks()).toEqual([false, false, false, false])
    await user.click(boxes(/Row 2/)[0])
    // Picking a new value includes the row.
    expect(ticks()).toEqual([true, false, false, true])
  })

  describe('when the household is changed again before the answer', () => {
    // What resolve returns for a household, with a flag to tell the answers apart.
    const answer = (id: number, name: string) =>
      Response.json(
        rowPlan(2, {
          household: { id, display_name: name },
          match: {
            kind: 'chosen',
            household_id: id,
            candidates: [],
            message: null,
          },
          flags: [`Answer for ${name}`],
        }),
      )
    const richard = () => answer(9, 'Richard Roe')
    const ann = () => answer(40, 'Ann Bad-Phone')
    // Lets a released answer reach the page.
    const settle = () => new Promise((r) => setTimeout(r, 20))

    async function chooseRichardThenAnn() {
      const lookups = { 9: deferred(), 40: deferred() }
      const opened = await openRows([rowPlan(2)], (init) => {
        const { household_id } = JSON.parse(init?.body as string)
        return lookups[household_id as 9 | 40].promise
      })
      await within(panel(/Row 2/)).findByRole('option', {
        name: 'Richard Roe, 1 guest',
      })
      await opened.user.selectOptions(householdSelect(), 'Richard Roe, 1 guest')
      await chooseAnn(opened.user)
      return { ...opened, lookups }
    }

    async function importedHousehold(
      user: ReturnType<typeof userEvent.setup>,
      fetchMock: ReturnType<typeof stubFetch>,
    ) {
      await user.click(importButton())
      await screen.findByRole('status')
      const [, init] = fetchMock.mock.calls.find(
        ([url]) => url === CONFIRM_URL,
      )!
      return JSON.parse(init?.body as string).rows[0].household_id
    }

    it('ignores an earlier answer that arrives first, and keeps Import waiting', async () => {
      const { lookups } = await chooseRichardThenAnn()

      lookups[9].release(richard())
      await settle()

      expect(householdSelect()).toHaveDisplayValue('Ann Bad-Phone, 1 guest')
      expect(screen.queryByText('Answer for Richard Roe')).toBeNull()
      expect(importButton()).toBeDisabled()
      lookups[40].release(ann())
      expect(
        await screen.findByText('Answer for Ann Bad-Phone'),
      ).toBeInTheDocument()
      expect(householdSelect()).toHaveDisplayValue('Ann Bad-Phone, 1 guest')
      await waitFor(() => expect(importButton()).toBeEnabled())
    })

    it('ignores an earlier answer that arrives last', async () => {
      const { user, fetchMock, lookups } = await chooseRichardThenAnn()

      lookups[40].release(ann())
      await settle()
      expect(importButton()).toBeDisabled()
      lookups[9].release(richard())
      await waitFor(() => expect(importButton()).toBeEnabled())

      expect(householdSelect()).toHaveDisplayValue('Ann Bad-Phone, 1 guest')
      expect(screen.getByText('Answer for Ann Bad-Phone')).toBeInTheDocument()
      expect(screen.queryByText('Answer for Richard Roe')).toBeNull()
      expect(await importedHousehold(user, fetchMock)).toBe(40)
    })

    it('does not report an earlier lookup that fails late', async () => {
      const { lookups } = await chooseRichardThenAnn()

      lookups[40].release(ann())
      await settle()
      lookups[9].release(notFound())
      await waitFor(() => expect(importButton()).toBeEnabled())

      expect(screen.queryByRole('alert')).toBeNull()
      expect(householdSelect()).toHaveDisplayValue('Ann Bad-Phone, 1 guest')
    })

    it('stays on the planned household when the latest lookup fails, even if an earlier one succeeds', async () => {
      const { user, fetchMock, lookups } = await chooseRichardThenAnn()

      lookups[40].release(notFound())
      await settle()
      lookups[9].release(richard())
      await waitFor(() => expect(importButton()).toBeEnabled())

      expect(screen.getByRole('alert')).toHaveTextContent(
        "That household wasn't found.",
      )
      expect(householdSelect()).toHaveDisplayValue('Jane & John Doe, 2 guests')
      expect(screen.queryByText('Answer for Richard Roe')).toBeNull()
      expect(await importedHousehold(user, fetchMock)).toBe(7)
    })
  })

  it('ignores an answer that arrives after a new file was previewed', async () => {
    const resolve = deferred()
    let previews = 0
    stubFetch({
      '/api/admin/me': me,
      [HOUSEHOLDS_URL]: () => Response.json(households),
      [PREVIEW_URL]: () => {
        previews += 1
        return Response.json(
          postablePlan([
            previews === 1
              ? rowPlan(2)
              : rowPlan(2, {
                  names_together: 'Newfile Person',
                  household: { id: 9, display_name: 'Richard Roe' },
                }),
          ]),
        )
      },
      [RESOLVE_URL]: () => resolve.promise,
    })
    renderRoute('/admin/import/postable')
    const user = await choose(csvFile())
    await screen.findByRole('list', { name: 'Summary' })
    await chooseAnn(user)

    await user.upload(
      screen.getByLabelText(/spreadsheet/i),
      csvFile('second.csv'),
    )
    await user.click(screen.getByRole('button', { name: 'Preview' }))
    await screen.findByText('Newfile Person')

    resolve.release(Response.json(moved))
    await new Promise((r) => setTimeout(r, 20))

    const row = panel(/Row 2/)
    expect(within(row).getByText('Newfile Person')).toBeInTheDocument()
    expect(
      within(row).getByRole('combobox', { name: 'Household' }),
    ).toHaveDisplayValue('Richard Roe, 1 guest')
    expect(
      screen.getByRole('button', { name: /^Import \d+ rows?$/ }),
    ).toBeEnabled()
  })
})

describe('ImportPostablePage: a slow preview', () => {
  it('is dropped when another file has been previewed since', async () => {
    const first = deferred()
    let previews = 0
    stubFetch({
      '/api/admin/me': me,
      [HOUSEHOLDS_URL]: () => Response.json(households),
      [PREVIEW_URL]: () => {
        previews += 1
        return previews === 1
          ? first.promise
          : Response.json(
              postablePlan([rowPlan(2, { names_together: 'Newfile Person' })]),
            )
      },
    })
    renderRoute('/admin/import/postable')
    const user = await choose(csvFile())
    await user.upload(
      screen.getByLabelText(/spreadsheet/i),
      csvFile('second.csv'),
    )
    await user.click(screen.getByRole('button', { name: 'Preview' }))
    await screen.findByText('Newfile Person')

    await act(async () =>
      first.release(
        Response.json(
          postablePlan([rowPlan(2, { names_together: 'Oldfile Person' })]),
        ),
      ),
    )

    expect(screen.getByText('Newfile Person')).toBeInTheDocument()
    expect(screen.queryByText('Oldfile Person')).toBeNull()
  })
})

describe('ImportPostablePage: rows that would change nothing', () => {
  const CONFIRM_URL = '/api/admin/imports/postable'
  const differing = rowPlan(2, {
    address: {
      proposed: {
        line1: '123 Example St',
        line2: '',
        city: 'Berthoud',
        state: 'CO',
        zip: '80513',
      },
      existing: {
        line1: '9 Old Example Rd',
        line2: '',
        city: 'Loveland',
        state: 'CO',
        zip: '80537',
      },
      same: false,
      errors: [],
    },
    people: [],
  })

  async function open(rows: ReturnType<typeof rowPlan>[]) {
    const fetchMock = stubFetch({
      '/api/admin/me': me,
      [HOUSEHOLDS_URL]: () => Response.json(households),
      [PREVIEW_URL]: () => Response.json(postablePlan(rows)),
      [CONFIRM_URL]: () =>
        Response.json({
          addresses_saved: 1,
          names_changed: 0,
          contacts_saved: 0,
          rows_applied: 1,
        }),
    })
    renderRoute('/admin/import/postable')
    const user = await choose(csvFile())
    await screen.findByRole('list', { name: 'Summary' })
    return { user, fetchMock }
  }

  it('does not count the row, says so, and disables Import with a reason', async () => {
    await open([differing])

    const button = screen.getByRole('button', { name: 'Import 0 rows' })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(/Nothing will change/)
    expect(
      within(panel(/Row 2/)).getByText(
        'Nothing will change unless you pick a new value',
      ),
    ).toBeInTheDocument()
  })

  it('does not block on a duplicate household, and counts once the new address is ticked', async () => {
    const other = rowPlan(3, {
      household: { id: 7, display_name: 'Jane & John Doe' },
    })
    const { user, fetchMock } = await open([differing, other])

    expect(screen.queryByText('Same household as row 2')).toBeNull()
    expect(screen.getByRole('button', { name: 'Import 1 row' })).toBeEnabled()

    await user.click(
      within(panel(/Row 2/)).getByRole('checkbox', {
        name: 'Use the new address',
      }),
    )
    expect(screen.getByText('Same household as row 3')).toBeInTheDocument()
    await user.click(
      within(panel(/Row 3/)).getByRole('checkbox', { name: 'Import this row' }),
    )
    await user.click(screen.getByRole('button', { name: 'Import 1 row' }))

    await screen.findByRole('status')
    const [, init] = fetchMock.mock.calls.find(([url]) => url === CONFIRM_URL)!
    expect(
      JSON.parse(init?.body as string).rows.map((r: { row: number }) => r.row),
    ).toEqual([2])
  })
})

describe('ImportPostablePage: back link', () => {
  it('sits above the title, inside the page', async () => {
    stubFetch({ '/api/admin/me': me })
    renderRoute('/admin/import/postable')

    const title = await screen.findByRole('heading', {
      level: 1,
      name: 'Import Postable addresses',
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
