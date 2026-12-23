import { screen, waitFor, within } from '@testing-library/react'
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
})
