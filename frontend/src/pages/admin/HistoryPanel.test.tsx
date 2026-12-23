import { focusManager, onlineManager } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { historyEntry, historyPage } from '../../test/history'
import { renderRoute } from '../../test/renderRoute'
import { stubFetch } from '../../test/stubFetch'

const HOUSEHOLD = '/api/admin/households/7'
const HISTORY = '/api/admin/households/7/history'

const household = {
  id: 7,
  display_name: 'The Does',
  plus_one_allowance: 0,
  guests: [],
  address: null,
  address_submitted_at: null,
  links: { address: 'https://example.com/h/fake-token-000000000011/address' },
}

type Answers = Record<string, () => Response | Promise<Response>>

function stubHistory(answers: Answers) {
  return stubFetch({
    '/api/admin/me': () => Response.json({ email: 'admin@example.com' }),
    [HOUSEHOLD]: () => Response.json(household),
    ...answers,
  })
}

const panel = async () =>
  within(await screen.findByRole('region', { name: 'History' }))

// A response a test releases by hand.
function held() {
  let release: (response: Response) => void = () => {}
  const promise = new Promise<Response>((resolve) => (release = resolve))
  return { reply: () => promise, release: (r: Response) => release(r) }
}

async function choose(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  option: string,
) {
  await user.click((await panel()).getByRole('combobox', { name: label }))
  await user.click(await screen.findByRole('option', { name: option }))
}

afterEach(() => {
  focusManager.setFocused(undefined)
  onlineManager.setOnline(true)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('HistoryPanel', () => {
  it('says it is loading', async () => {
    stubHistory({ [HISTORY]: () => new Promise<Response>(() => {}) })
    renderRoute('/admin/households/7')

    expect((await panel()).getByRole('status')).toHaveTextContent('Loading…')
  })

  it('lists each change with its subject, action, actor and time', async () => {
    vi.stubEnv('TZ', 'America/Denver')
    stubHistory({
      [HISTORY]: () =>
        historyPage([
          historyEntry(),
          historyEntry({
            id: 2,
            table: 'household',
            action: 'insert',
            actor: 'system',
            subject: null,
            changes: [],
          }),
        ]),
    })
    renderRoute('/admin/households/7')

    const region = await panel()
    const [first, second] = await region.findAllByRole('listitem')
    expect(first).toHaveTextContent('Guest · Changed')
    expect(first).toHaveTextContent('Jane Doe')
    expect(first).toHaveTextContent('Admin')
    expect(first).toHaveTextContent('Jan 2, 2027, 12:30 PM MST')
    expect(first).toHaveTextContent('Janie')
    expect(first).toHaveTextContent('JD')
    expect(second).toHaveTextContent('Household · Added')
    expect(second).toHaveTextContent('System')
  })

  it('reads an update as old changed to new, and keeps secrets out', async () => {
    stubHistory({
      [HISTORY]: () =>
        historyPage([
          historyEntry({
            table: 'household',
            subject: null,
            changes: [
              { field: 'city', before: null, after: 'Anytown', hidden: false },
              {
                field: 'link_token',
                before: 'old-fake',
                after: 'new-fake',
                hidden: true,
              },
            ],
          }),
        ]),
    })
    renderRoute('/admin/households/7')

    const region = await panel()
    const item = await region.findByRole('listitem')
    const city = within(item).getByText(/City:/)
    expect(city).toHaveTextContent('City: Not set → changed to Anytown')
    expect(within(city).getByText('→')).toHaveAttribute('aria-hidden', 'true')
    expect(within(city).getByText('changed to')).toHaveClass('sr-only')
    expect(item).toHaveTextContent('Personal link changed (not shown)')
    expect(item).not.toHaveTextContent(/old-fake|new-fake/)
  })

  it('says so when there is nothing yet', async () => {
    stubHistory({ [HISTORY]: () => historyPage() })
    renderRoute('/admin/households/7')

    expect(
      await (await panel()).findByText('No changes recorded yet.'),
    ).toBeInTheDocument()
  })

  it('shows an alert when the history fails to load', async () => {
    stubHistory({
      [HISTORY]: () => Response.json({ detail: 'x' }, { status: 500 }),
    })
    renderRoute('/admin/households/7')

    expect(await (await panel()).findByRole('alert')).toHaveTextContent(
      "Couldn't load the history.",
    )
  })

  it('says so when the household has been removed', async () => {
    stubHistory({
      [HISTORY]: () =>
        Response.json({ detail: 'Household not found' }, { status: 404 }),
    })
    renderRoute('/admin/households/7')

    expect(await (await panel()).findByRole('alert')).toHaveTextContent(
      "This household is no longer on the list, so its history isn't available.",
    )
  })

  it('goes to the login page on a 401', async () => {
    stubHistory({
      [HISTORY]: () =>
        Response.json({ detail: 'Not logged in' }, { status: 401 }),
    })
    const router = renderRoute('/admin/households/7')

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )
  })

  describe('filters', () => {
    const rows = () =>
      historyPage([historyEntry({ subject: 'Unfiltered Row' })])
    const match = () => historyPage([historyEntry({ subject: 'Filtered Row' })])

    it.each([
      ['What', 'Guest', 'table=guest'],
      ['What', 'RSVP answer', 'table=rsvp_response'],
      ['Action', 'Deleted', 'action=delete'],
      ['Changed by', 'Household', 'actor=household'],
    ])('asks for %s: %s', async (label, option, query) => {
      stubHistory({
        [HISTORY]: rows,
        [`${HISTORY}?${query}`]: match,
      })
      renderRoute('/admin/households/7')
      const user = userEvent.setup()
      await (await panel()).findByText(/Unfiltered Row/)

      await choose(user, label, option)

      const region = await panel()
      expect(await region.findByText(/Filtered Row/)).toBeInTheDocument()
      const trigger = region.getByRole('combobox', { name: label })
      expect(trigger).toHaveTextContent(option)
      await waitFor(() => expect(trigger).toHaveFocus())
    })

    it('combines them', async () => {
      stubHistory({
        [HISTORY]: rows,
        [`${HISTORY}?table=guest`]: rows,
        [`${HISTORY}?table=guest&actor=admin`]: match,
      })
      renderRoute('/admin/households/7')
      const user = userEvent.setup()

      await choose(user, 'What', 'Guest')
      await choose(user, 'Changed by', 'Admin')

      expect(
        await (await panel()).findByText(/Filtered Row/),
      ).toBeInTheDocument()
    })

    it('never shows one filter’s rows, or a late answer, under another', async () => {
      const slow = held()
      stubHistory({
        [HISTORY]: rows,
        [`${HISTORY}?action=insert`]: slow.reply,
        [`${HISTORY}?action=delete`]: match,
      })
      renderRoute('/admin/households/7')
      const user = userEvent.setup()
      const region = await panel()
      await region.findByText(/Unfiltered Row/)

      await choose(user, 'Action', 'Added')
      expect(region.queryByText(/Unfiltered Row/)).not.toBeInTheDocument()
      expect(region.getByRole('status')).toHaveTextContent('Loading…')

      await choose(user, 'Action', 'Deleted')
      await region.findByText(/Filtered Row/)
      await act(async () => {
        slow.release(historyPage([historyEntry({ subject: 'Late Row' })]))
      })

      expect(region.queryByText(/Late Row/)).not.toBeInTheDocument()
      expect(region.getByText(/Filtered Row/)).toBeInTheDocument()
    })

    it('says when nothing matches, and clears them all', async () => {
      stubHistory({
        [HISTORY]: rows,
        [`${HISTORY}?action=insert`]: () => historyPage(),
      })
      renderRoute('/admin/households/7')
      const user = userEvent.setup()
      const region = await panel()
      await region.findByText(/Unfiltered Row/)
      const status = region.getByRole('status')
      const clear = region.getByRole('button', { name: 'Clear filters' })

      await choose(user, 'Action', 'Added')

      await waitFor(() =>
        expect(status).toHaveTextContent('No changes match these filters.'),
      )

      await user.click(clear)

      expect(await region.findByText(/Unfiltered Row/)).toBeInTheDocument()
      expect(clear).toBeInTheDocument()
      expect(clear).toHaveFocus()
      expect(
        region.getByRole('combobox', { name: 'Action' }),
      ).toHaveTextContent('Any action')
      expect(status).toBeEmptyDOMElement()
    })
  })

  describe('dates', () => {
    const rows = () =>
      historyPage([historyEntry({ subject: 'Unfiltered Row' })])
    const match = () => historyPage([historyEntry({ subject: 'Filtered Row' })])
    const url = (query: Record<string, string>) =>
      `${HISTORY}?${new URLSearchParams(query)}`

    // Every history request made with a filter.
    const filtered = (fetchMock: ReturnType<typeof stubHistory>) =>
      fetchMock.mock.calls
        .map(([called]) => called)
        .filter((called) => called.startsWith(`${HISTORY}?`))

    async function open() {
      renderRoute('/admin/households/7')
      const region = await panel()
      await region.findByText(/Unfiltered Row/)
      const enter = (label: 'From' | 'To', value: string) =>
        fireEvent.change(region.getByLabelText(label), { target: { value } })
      return { region, enter }
    }

    // Denver is 7 hours behind UTC in winter and 6 in summer, and its clocks change on
    // March 14 and November 7, 2027.
    it.each([
      [
        '2027-01-01',
        '2027-01-01T07:00:00.000Z',
        '2027-01-02T07:00:00.000Z',
        24,
      ],
      [
        '2027-03-14',
        '2027-03-14T07:00:00.000Z',
        '2027-03-15T06:00:00.000Z',
        23,
      ],
      [
        '2027-11-07',
        '2027-11-07T06:00:00.000Z',
        '2027-11-08T07:00:00.000Z',
        25,
      ],
    ])(
      'asks for the whole of %s in the local time zone',
      async (day, since, until, hours) => {
        vi.stubEnv('TZ', 'America/Denver')
        expect((Date.parse(until) - Date.parse(since)) / 3_600_000).toBe(hours)
        stubHistory({
          [HISTORY]: rows,
          [url({ since })]: rows,
          [url({ since, until })]: match,
        })
        const { region, enter } = await open()

        enter('From', day)
        enter('To', day)

        expect(await region.findByText(/Filtered Row/)).toBeInTheDocument()
      },
    )

    it('says when From is after To, and asks for nothing', async () => {
      vi.stubEnv('TZ', 'America/Denver')
      const since = '2027-01-02T07:00:00.000Z'
      const fetchMock = stubHistory({
        [HISTORY]: rows,
        [url({ since })]: rows,
      })
      const { region, enter } = await open()
      enter('From', '2027-01-02')
      await region.findByText(/Unfiltered Row/)

      enter('To', '2027-01-01')

      const alert = region.getByRole('alert')
      expect(alert).toHaveTextContent('“From” is after “To”.')
      for (const label of ['From', 'To']) {
        const input = region.getByLabelText(label)
        expect(input).toHaveAttribute('aria-invalid', 'true')
        expect(input).toHaveAccessibleDescription('“From” is after “To”.')
      }
      expect(region.queryByRole('listitem')).not.toBeInTheDocument()
      expect(region.getByRole('status')).toBeEmptyDOMElement()
      expect(filtered(fetchMock)).toEqual([url({ since })])
    })

    it('asks for nothing while a year is half typed', async () => {
      const fetchMock = stubHistory({ [HISTORY]: rows })
      const { region, enter } = await open()

      enter('From', '0202-01-01')

      expect(region.getByRole('status')).toHaveTextContent(
        'Finish the date to see changes.',
      )
      expect(region.queryByRole('listitem')).not.toBeInTheDocument()
      expect(filtered(fetchMock)).toEqual([])
    })

    // A date field with only some parts filled in has the value '' and `badInput` set,
    // which jsdom doesn't do for dates, so it's set by hand.
    function partly(input: HTMLElement) {
      const state = { badInput: false }
      Object.defineProperty(input, 'validity', {
        configurable: true,
        get: () => state,
      })
      return state
    }

    it('asks for nothing when part of a date is deleted', async () => {
      vi.stubEnv('TZ', 'America/Denver')
      const since = '2027-03-05T07:00:00.000Z'
      const fetchMock = stubHistory({
        [HISTORY]: rows,
        [url({ since })]: match,
      })
      const { region, enter } = await open()
      const field = partly(region.getByLabelText('From'))
      enter('From', '2027-03-05')
      await region.findByText(/Filtered Row/)
      const before = fetchMock.mock.calls.length

      field.badInput = true
      enter('From', '')

      expect(region.getByRole('status')).toHaveTextContent(
        'Finish the date to see changes.',
      )
      expect(region.queryByRole('listitem')).not.toBeInTheDocument()
      expect(fetchMock.mock.calls).toHaveLength(before)
    })

    // The value stays '' both ways, so React reports no change.
    it.each([
      ['input', fireEvent.input],
      ['keyup', fireEvent.keyUp],
      ['blur', fireEvent.blur],
    ])(
      'notices on %s that an empty field got or lost part of a date',
      async (_, fire) => {
        stubHistory({ [HISTORY]: rows })
        const { region } = await open()
        const input = region.getByLabelText('To')
        const field = partly(input)

        field.badInput = true
        fire(input)

        expect(region.getByRole('status')).toHaveTextContent(
          'Finish the date to see changes.',
        )
        expect(region.queryByRole('listitem')).not.toBeInTheDocument()

        field.badInput = false
        fire(input)

        expect(await region.findByText(/Unfiltered Row/)).toBeInTheDocument()
        expect(region.getByRole('status')).toBeEmptyDOMElement()
      },
    )

    it('is emptied by Clear filters', async () => {
      stubHistory({ [HISTORY]: rows })
      const { region, enter } = await open()
      enter('From', '0202-01-01')
      const user = userEvent.setup()

      await user.click(region.getByRole('button', { name: 'Clear filters' }))

      expect(region.getByLabelText('From')).toHaveValue('')
      expect(await region.findByText(/Unfiltered Row/)).toBeInTheDocument()
    })
  })

  describe('older changes', () => {
    const row = (id: number) => historyEntry({ id, subject: `Row ${id}` })
    const older = `${HISTORY}?before=3`
    const first = () => historyPage([row(4), row(3)], 3)
    const last = () => historyPage([row(2), row(1)])

    const names = (region: Awaited<ReturnType<typeof panel>>) =>
      region
        .queryAllByRole('listitem')
        .map((item) => /Row \d/.exec(item.textContent ?? '')?.[0])

    const calls = (fetchMock: ReturnType<typeof stubHistory>, url: string) =>
      fetchMock.mock.calls.filter(([called]) => called === url).length

    async function open(answers: Answers) {
      const fetchMock = stubHistory({ [HISTORY]: first, ...answers })
      renderRoute('/admin/households/7')
      const user = userEvent.setup()
      const region = await panel()
      await region.findByText(/Row 4/)
      const button = () =>
        region.getByRole('button', { name: /^(Show older|Loading…)$/ })
      return { fetchMock, user, region, button }
    }

    // What the query client does when the admin comes back to the tab.
    async function comeBack() {
      await act(async () => {
        focusManager.setFocused(false)
        focusManager.setFocused(true)
      })
    }

    it('adds them below, and focuses the first once the button is gone', async () => {
      const { user, region, button } = await open({ [older]: last })

      await user.click(button())

      await region.findByText(/Row 1/)
      expect(names(region)).toEqual(['Row 4', 'Row 3', 'Row 2', 'Row 1'])
      expect(
        region.queryByRole('button', { name: 'Show older' }),
      ).not.toBeInTheDocument()
      await waitFor(() =>
        expect(region.getAllByRole('listitem')[2]).toHaveFocus(),
      )
    })

    it('leaves focus on the button while there is more', async () => {
      const { user, region, button } = await open({
        [older]: () => historyPage([row(2)], 2),
      })

      await user.click(button())

      await region.findByText(/Row 2/)
      await waitFor(() => expect(button()).toHaveTextContent('Show older'))
      expect(button()).toHaveFocus()
    })

    it('keeps the filters when asking', async () => {
      const { user, region, button } = await open({
        [`${HISTORY}?action=update`]: first,
        [`${HISTORY}?action=update&before=3`]: last,
      })
      await choose(user, 'Action', 'Changed')
      await region.findByText(/Row 4/)

      await user.click(button())

      expect(await region.findByText(/Row 1/)).toBeInTheDocument()
    })

    it('holds the button while loading, without disabling it', async () => {
      const slow = held()
      const { fetchMock, user, button } = await open({ [older]: slow.reply })

      await user.click(button())

      await waitFor(() => expect(button()).toHaveTextContent('Loading…'))
      expect(button()).toHaveAttribute('aria-disabled', 'true')
      expect(button()).not.toBeDisabled()
      expect(button()).toHaveFocus()
      await user.click(button())
      expect(calls(fetchMock, older)).toBe(1)
    })

    it('asks once for two clicks before the button redraws', async () => {
      const slow = held()
      const { fetchMock, button } = await open({ [older]: slow.reply })

      act(() => {
        button().click()
        button().click()
      })

      expect(calls(fetchMock, older)).toBe(1)
    })

    it('keeps the rows when it fails, and tries again on the next click', async () => {
      let status = 500
      const { fetchMock, user, region, button } = await open({
        [older]: () =>
          status === 200 ? last() : Response.json({ detail: 'x' }, { status }),
      })

      await user.click(button())

      expect(await region.findByRole('alert')).toHaveTextContent(
        "Couldn't load older changes. Try again.",
      )
      expect(names(region)).toEqual(['Row 4', 'Row 3'])
      expect(button()).toHaveFocus()

      status = 200
      await user.click(button())

      expect(await region.findByText(/Row 1/)).toBeInTheDocument()
      expect(calls(fetchMock, older)).toBe(2)
      expect(region.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('reads every loaded page again without repeating or dropping a row', async () => {
      let added = false
      const { user, region, button } = await open({
        [HISTORY]: () => (added ? historyPage([row(5), row(4)], 4) : first()),
        [older]: last,
        [`${HISTORY}?before=4`]: () => historyPage([row(3), row(2)], 2),
      })
      await user.click(button())
      await region.findByText(/Row 1/)

      added = true
      await comeBack()

      await region.findByText(/Row 5/)
      expect(names(region)).toEqual(['Row 5', 'Row 4', 'Row 3', 'Row 2'])
      // The oldest one moved past the pages loaded, so there's a button for it again.
      expect(button()).toHaveTextContent('Show older')
    })

    it('keeps the rows when reading them again fails', async () => {
      let fail = false
      const { region } = await open({
        [HISTORY]: () =>
          fail ? Response.json({ detail: 'x' }, { status: 500 }) : first(),
      })

      fail = true
      await comeBack()

      expect(await region.findByRole('alert')).toHaveTextContent(
        "Couldn't update the history.",
      )
      expect(names(region)).toEqual(['Row 4', 'Row 3'])
    })

    it('leaves a refresh under way to finish', async () => {
      let again = false
      const slow = held()
      const { fetchMock, user, button } = await open({
        [HISTORY]: () => (again ? slow.reply() : first()),
        [older]: last,
      })
      again = true
      await comeBack()

      await waitFor(() =>
        expect(button()).toHaveAttribute('aria-disabled', 'true'),
      )
      await user.click(button())

      expect(calls(fetchMock, older)).toBe(0)
    })

    it('says it is waiting while offline', async () => {
      const { fetchMock, user, region, button } = await open({ [older]: last })
      act(() => onlineManager.setOnline(false))

      await user.click(button())

      await waitFor(() =>
        expect(region.getByRole('status')).toHaveTextContent("You're offline."),
      )
      expect(button()).toHaveAttribute('aria-disabled', 'true')
      expect(names(region)).toEqual(['Row 4', 'Row 3'])

      await act(async () => onlineManager.setOnline(true))

      await region.findByText(/Row 1/)
      expect(calls(fetchMock, older)).toBe(1)
      expect(region.getByRole('status')).toBeEmptyDOMElement()
    })
  })

  describe('gift claims', () => {
    // The note names the venue's day, as the registry page does, whatever the browser's zone:
    // midnight in Colorado is still the day before in California.
    beforeEach(() => vi.stubEnv('TZ', 'America/Los_Angeles'))

    const REVEAL = '2027-11-20T07:00:00Z'
    const NOTE = 'Gift claims are hidden until November 20, 2027.'

    async function options(user: ReturnType<typeof userEvent.setup>) {
      await user.click((await panel()).getByRole('combobox', { name: 'What' }))
      await screen.findByRole('option', { name: 'Guest' })
      return screen.getAllByRole('option').map((option) => option.textContent)
    }

    it('says when they appear, and offers no filter for them', async () => {
      stubHistory({
        [HISTORY]: () => historyPage([historyEntry()], null, REVEAL),
      })
      renderRoute('/admin/households/7')

      expect(await (await panel()).findByText(NOTE)).toBeInTheDocument()
      expect(await options(userEvent.setup())).not.toContain('Gift claim')
    })

    it('offers the filter and no note once they are revealed', async () => {
      stubHistory({ [HISTORY]: () => historyPage([historyEntry()]) })
      renderRoute('/admin/households/7')
      await (await panel()).findByRole('listitem')

      expect((await panel()).queryByText(/Gift claims/)).not.toBeInTheDocument()
      expect(await options(userEvent.setup())).toContain('Gift claim')
    })

    it('offers neither before the first answer', async () => {
      stubHistory({ [HISTORY]: () => new Promise<Response>(() => {}) })
      renderRoute('/admin/households/7')

      expect(await options(userEvent.setup())).not.toContain('Gift claim')
      expect(screen.queryByText(/Gift claims/)).not.toBeInTheDocument()
    })

    it('keeps the note while other filters are being read', async () => {
      stubHistory({
        [HISTORY]: () => historyPage([historyEntry()], null, REVEAL),
        [`${HISTORY}?action=delete`]: () => new Promise<Response>(() => {}),
      })
      renderRoute('/admin/households/7')
      const region = await panel()
      await region.findByText(NOTE)

      await choose(userEvent.setup(), 'Action', 'Deleted')

      expect(region.getByText(NOTE)).toBeInTheDocument()
    })

    it('drops the note when an older page says they are revealed', async () => {
      stubHistory({
        [HISTORY]: () => historyPage([historyEntry({ id: 4 })], 4, REVEAL),
        [`${HISTORY}?before=4`]: () =>
          historyPage([historyEntry({ id: 3 })], null, null),
      })
      renderRoute('/admin/households/7')
      const region = await panel()
      await region.findByText(NOTE)
      const user = userEvent.setup()

      await user.click(region.getByRole('button', { name: 'Show older' }))

      await waitFor(() =>
        expect(region.queryByText(NOTE)).not.toBeInTheDocument(),
      )
      expect(await options(user)).toContain('Gift claim')
    })
  })

  // Safari before 17 and Chrome before 113.
  it('sends filters and cursors where URLSearchParams has no size', async () => {
    vi.spyOn(URLSearchParams.prototype, 'size', 'get').mockReturnValue(
      undefined as unknown as number,
    )
    stubHistory({
      [HISTORY]: () => historyPage([historyEntry({ subject: 'Unfiltered' })]),
      [`${HISTORY}?action=update`]: () =>
        historyPage([historyEntry({ id: 4, subject: 'Newer' })], 4),
      [`${HISTORY}?action=update&before=4`]: () =>
        historyPage([historyEntry({ id: 3, subject: 'Older' })]),
    })
    renderRoute('/admin/households/7')
    const region = await panel()
    await region.findByText(/Unfiltered/)
    const user = userEvent.setup()

    await choose(user, 'Action', 'Changed')
    await region.findByText(/Newer/)
    await user.click(region.getByRole('button', { name: 'Show older' }))

    expect(await region.findByText(/Older/)).toBeInTheDocument()
  })

  const withJane = {
    ...household,
    guests: [
      {
        id: 11,
        first_name: 'Jane',
        last_name: 'Doe',
        nickname: null,
        added_by_household: false,
        email: null,
        phone: null,
      },
    ],
  }

  // #107's dialogs close once the household is read again. The history isn't part of that:
  // a failing read would hold the dialog through every retry.
  it('is read again after a guest edit, without holding the dialog', async () => {
    let reads = 0
    stubHistory({
      [HOUSEHOLD]: () => Response.json(withJane),
      [`${HOUSEHOLD}/guests/11`]: () => new Response(null, { status: 204 }),
      [HISTORY]: () =>
        reads++ === 0 ? historyPage() : new Promise<Response>(() => {}),
    })
    renderRoute('/admin/households/7')
    const user = userEvent.setup()
    await (await panel()).findByText('No changes recorded yet.')
    await user.click(screen.getByRole('button', { name: 'Edit Jane Doe' }))
    const dialog = within(await screen.findByRole('dialog'))

    await user.type(dialog.getByLabelText('First name'), 't')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    )
    expect(reads).toBe(2)
  })

  it('shows a guest edit saved while its first read is still out', async () => {
    const first = held()
    let reads = 0
    stubHistory({
      [HOUSEHOLD]: () => Response.json(withJane),
      [`${HOUSEHOLD}/guests/11`]: () => new Response(null, { status: 204 }),
      [HISTORY]: () =>
        reads++ === 0
          ? first.reply()
          : historyPage([historyEntry({ id: 2, subject: 'After' })]),
    })
    renderRoute('/admin/households/7')
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole('button', { name: 'Edit Jane Doe' }),
    )
    const dialog = within(await screen.findByRole('dialog'))
    await user.type(dialog.getByLabelText('First name'), 't')
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    )

    // The answer from before the edit comes last, and is ignored.
    await act(async () =>
      first.release(historyPage([historyEntry({ subject: 'Before' })])),
    )

    expect(await (await panel()).findByText(/After/)).toBeInTheDocument()
    expect((await panel()).queryByText(/Before/)).not.toBeInTheDocument()
  })
})
