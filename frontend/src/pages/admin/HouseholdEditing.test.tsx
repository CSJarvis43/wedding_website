import { screen, waitFor, within } from '@testing-library/react'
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
  email: 'jane@example.com',
  phone: '+12025550100',
}

const household = {
  id: 7,
  display_name: 'The Doe Family',
  plus_one_allowance: 1,
  guests: [jane],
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

afterEach(() => vi.unstubAllGlobals())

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

    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/login'),
    )
  })
})
