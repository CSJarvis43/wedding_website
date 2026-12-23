import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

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
})
