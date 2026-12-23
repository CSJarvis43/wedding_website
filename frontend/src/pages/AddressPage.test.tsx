import { onlineManager } from '@tanstack/react-query'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderRoute } from '@/test/renderRoute'
import { stubFetch } from '@/test/stubFetch'
import { stubMatchMedia } from '@/test/stubMatchMedia'

const ME = '/api/household/me'
const ADDRESS = '/api/household/address'

const me = (has_address = false) =>
  Response.json({ id: 1, display_name: 'The Doe Family', has_address })

const saved = () => new Response(null, { status: 204 })

const FILLED = {
  line1: '  123 Example St ',
  line2: ' Apt 4 ',
  city: ' Anytown ',
  state: 'CO',
  zip: ' 80513 ',
}

beforeEach(() => {
  stubMatchMedia()
})

afterEach(() => {
  onlineManager.setOnline(true)
  vi.unstubAllGlobals()
})

async function fillIn(
  user: ReturnType<typeof userEvent.setup>,
  values = FILLED,
) {
  await user.type(await screen.findByLabelText('Street address'), values.line1)
  await user.type(
    screen.getByLabelText(/Apartment, suite or unit/),
    values.line2,
  )
  await user.type(screen.getByLabelText('City'), values.city)
  await user.selectOptions(screen.getByLabelText('State'), values.state)
  await user.type(screen.getByLabelText('ZIP code'), values.zip)
}

const send = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: 'Send address' }))

function putCalls(fetchMock: ReturnType<typeof stubFetch>) {
  return fetchMock.mock.calls.filter(([url]) => url === ADDRESS)
}

describe('AddressPage', () => {
  it('greets the household by name and asks for the address', async () => {
    stubFetch({ [ME]: () => me() })
    renderRoute('/address')

    expect(
      await screen.findByText(
        'Hi, The Doe Family. Where should we send your invitation?',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 1, name: 'Your address' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('group', { name: 'Mailing address' }),
    ).toBeInTheDocument()
  })

  it('has a field for each part, with the phone autofill hints', async () => {
    stubFetch({ [ME]: () => me() })
    renderRoute('/address')

    expect(await screen.findByLabelText('Street address')).toHaveAttribute(
      'autocomplete',
      'address-line1',
    )
    expect(screen.getByLabelText(/Apartment, suite or unit/)).toHaveAttribute(
      'autocomplete',
      'address-line2',
    )
    expect(screen.getByLabelText('City')).toHaveAttribute(
      'autocomplete',
      'address-level2',
    )
    expect(screen.getByLabelText('State')).toHaveAttribute(
      'autocomplete',
      'address-level1',
    )
    expect(screen.getByLabelText('ZIP code')).toHaveAttribute(
      'autocomplete',
      'postal-code',
    )
    expect(screen.getByLabelText('ZIP code')).toHaveAttribute(
      'inputmode',
      'numeric',
    )
    // A native select, so phones show their own picker. 50 states and DC come first.
    const state = screen.getByLabelText('State')
    expect(state.tagName).toBe('SELECT')
    expect(screen.getByRole('option', { name: 'Colorado' })).toBeInTheDocument()
    expect(
      screen.getByRole('option', { name: 'Puerto Rico' }),
    ).toBeInTheDocument()
  })

  it('shows the address-on-file note only when one is on file', async () => {
    stubFetch({ [ME]: () => me(true) })
    renderRoute('/address')

    expect(
      await screen.findByText(
        'We already have an address for you. Send a new one only if it has changed.',
      ),
    ).toBeInTheDocument()
  })

  it('has no note when there is no address, and never shows an address back', async () => {
    stubFetch({ [ME]: () => me(false) })
    renderRoute('/address')

    await screen.findByLabelText('Street address')
    expect(
      screen.queryByText(/already have an address/),
    ).not.toBeInTheDocument()
    expect(screen.getByLabelText('Street address')).toHaveValue('')
  })

  it('shows inline errors linked to their fields, sends nothing, and focuses the first', async () => {
    const fetchMock = stubFetch({ [ME]: () => me() })
    renderRoute('/address')
    const user = userEvent.setup()
    await screen.findByLabelText('Street address')

    await send(user)

    const line1 = screen.getByLabelText('Street address')
    expect(line1).toHaveAccessibleDescription('Enter your street address.')
    expect(line1).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('City')).toHaveAccessibleDescription(
      'Enter your city.',
    )
    expect(screen.getByLabelText('State')).toHaveAccessibleDescription(
      'Choose your state.',
    )
    expect(screen.getByLabelText('ZIP code')).toHaveAccessibleDescription(
      'Enter a ZIP like 80513 or 80513-1234.',
    )
    expect(line1).toHaveFocus()
    expect(putCalls(fetchMock)).toHaveLength(0)
  })

  it('sends the exact trimmed address and thanks the household, moving focus to the thanks', async () => {
    const fetchMock = stubFetch({ [ME]: () => me(), [ADDRESS]: saved })
    renderRoute('/address')
    const user = userEvent.setup()
    await fillIn(user)

    await send(user)

    const heading = await screen.findByRole('heading', { name: 'Thank you!' })
    expect(heading).toHaveFocus()
    expect(
      screen.getByText("We'll mail your invitation there."),
    ).toBeInTheDocument()
    const calls = putCalls(fetchMock)
    expect(calls).toHaveLength(1)
    expect(calls[0][1]).toEqual(expect.objectContaining({ method: 'PUT' }))
    expect(JSON.parse(calls[0][1]?.body as string)).toEqual({
      line1: '123 Example St',
      line2: 'Apt 4',
      city: 'Anytown',
      state: 'CO',
      zip: '80513',
      household_id: 1,
    })
    expect(screen.queryByLabelText('Street address')).not.toBeInTheDocument()
  })

  it('keeps what was typed and says who is signed in when another link took over', async () => {
    let household = { id: 1, display_name: 'The Doe Family' }
    let puts = 0
    const fetchMock = stubFetch({
      [ME]: () => Response.json({ ...household, has_address: false }),
      [ADDRESS]: () =>
        ++puts === 1
          ? Response.json(
              { detail: "You're now signed in as another household" },
              { status: 409 },
            )
          : saved(),
    })
    renderRoute('/address')
    const user = userEvent.setup()
    await fillIn(user)
    household = { id: 2, display_name: 'The Roe Family' }

    await send(user)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "You're now signed in as The Roe Family. Check that's right, then send again.",
    )
    expect(screen.getByLabelText('Street address')).toHaveValue(FILLED.line1)
    expect(
      screen.queryByRole('heading', { name: 'Thank you!' }),
    ).not.toBeInTheDocument()

    await send(user)

    await screen.findByRole('heading', { name: 'Thank you!' })
    const bodies = putCalls(fetchMock).map(
      ([, init]) => JSON.parse(init?.body as string).household_id,
    )
    expect(bodies).toEqual([1, 2])
  })

  it.each([
    ['line1', 'Street address', 'Check your street address.'],
    [
      'line2',
      /Apartment, suite or unit/,
      'Check your apartment, suite or unit.',
    ],
    ['city', 'City', 'Check your city.'],
    ['state', 'State', 'Choose your state.'],
    ['zip', 'ZIP code', 'Enter a ZIP like 80513 or 80513-1234.'],
  ] as const)(
    'keeps what was typed and shows the %s error when the server rejects it',
    async (field, label, message) => {
      stubFetch({
        [ME]: () => me(),
        [ADDRESS]: () =>
          Response.json(
            { detail: [{ loc: ['body', field], type: 'value_error' }] },
            { status: 422 },
          ),
      })
      renderRoute('/address')
      const user = userEvent.setup()
      await fillIn(user)

      await send(user)

      await waitFor(() =>
        expect(screen.getByLabelText(label)).toHaveAccessibleDescription(
          message,
        ),
      )
      expect(screen.getByLabelText(label)).toHaveFocus()
      expect(screen.getByLabelText('Street address')).toHaveValue(
        '  123 Example St ',
      )
      expect(screen.getByLabelText('City')).toHaveValue(' Anytown ')
      expect(screen.getByLabelText('State')).toHaveValue('CO')
    },
  )

  it('shows every field the server names, and focuses the first in form order', async () => {
    stubFetch({
      [ME]: () => me(),
      [ADDRESS]: () =>
        Response.json(
          {
            detail: [
              { loc: ['body', 'zip'], type: 'value_error' },
              { loc: ['body', 'city'], type: 'value_error' },
              { loc: ['body', 'line1'], type: 'value_error' },
            ],
          },
          { status: 422 },
        ),
    })
    renderRoute('/address')
    const user = userEvent.setup()
    await fillIn(user)

    await send(user)

    await waitFor(() =>
      expect(screen.getByLabelText('Street address')).toHaveFocus(),
    )
    expect(screen.getByLabelText('City')).toHaveAccessibleDescription(
      'Check your city.',
    )
    expect(screen.getByLabelText('ZIP code')).toHaveAccessibleDescription(
      'Enter a ZIP like 80513 or 80513-1234.',
    )
    expect(screen.getByLabelText('State')).not.toHaveAttribute('aria-invalid')
  })

  it('shows a general error when the server names a field the form does not have', async () => {
    stubFetch({
      [ME]: () => me(),
      [ADDRESS]: () =>
        Response.json(
          { detail: [{ loc: ['body', 'country'], type: 'value_error' }] },
          { status: 422 },
        ),
    })
    renderRoute('/address')
    const user = userEvent.setup()
    await fillIn(user)

    await send(user)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Something went wrong. Try again.',
    )
    expect(screen.getByLabelText('Street address')).toHaveValue(
      '  123 Example St ',
    )
  })

  it('asks for the personal link when the PUT is 401 (the link was reset mid-form)', async () => {
    stubFetch({
      [ME]: () => me(),
      [ADDRESS]: () =>
        Response.json({ detail: 'Open your personal link' }, { status: 401 }),
    })
    renderRoute('/address')
    const user = userEvent.setup()
    await fillIn(user)

    await send(user)

    expect(
      await screen.findByText(
        'Open the personal link we sent you to continue.',
      ),
    ).toBeInTheDocument()
  })

  it.each([
    ['a server error', () => new Response(null, { status: 500 })],
    [
      'a network failure',
      () => Promise.reject(new TypeError('Failed to fetch')),
    ],
  ])(
    'keeps the input and re-enables the button after %s',
    async (_name, fail) => {
      stubFetch({
        [ME]: () => me(),
        [ADDRESS]: fail as () => Response,
      })
      renderRoute('/address')
      const user = userEvent.setup()
      await fillIn(user)

      await send(user)

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Something went wrong. Try again.',
      )
      expect(screen.getByLabelText('City')).toHaveValue(' Anytown ')
      expect(screen.getByRole('button', { name: 'Send address' })).toBeEnabled()
    },
  )

  it('disables the button while sending, and sends once', async () => {
    const fetchMock = stubFetch({
      [ME]: () => me(),
      [ADDRESS]: () => new Promise<Response>(() => {}) as never,
    })
    renderRoute('/address')
    const user = userEvent.setup()
    await fillIn(user)

    await send(user)

    const button = await screen.findByRole('button', { name: 'Saving…' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    await user.type(screen.getByLabelText('ZIP code'), '{Enter}')
    expect(putCalls(fetchMock)).toHaveLength(1)
  })

  it('fails at once when offline, and sends nothing later', async () => {
    const fetchMock = stubFetch({
      [ME]: () => me(),
      [ADDRESS]: () =>
        Promise.reject(new TypeError('Failed to fetch')) as never,
    })
    renderRoute('/address')
    const user = userEvent.setup()
    await fillIn(user)
    act(() => onlineManager.setOnline(false))

    await send(user)

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    act(() => onlineManager.setOnline(true))
    expect(putCalls(fetchMock)).toHaveLength(1)
  })

  it('holds every field while sending, so nothing typed is thrown away', async () => {
    stubFetch({
      [ME]: () => me(),
      [ADDRESS]: () => new Promise<Response>(() => {}) as never,
    })
    renderRoute('/address')
    const user = userEvent.setup()
    await fillIn(user)
    await send(user)
    await screen.findByRole('button', { name: 'Saving…' })
    const street = screen.getByLabelText('Street address')

    await user.type(street, ' and more')
    await user.selectOptions(screen.getByLabelText('State'), 'NY')

    expect(street).toHaveValue(FILLED.line1)
    expect(street).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByLabelText('State')).toHaveValue(FILLED.state)
  })

  it('after sending, "Send a different address" shows the note and an empty form with focus on line 1', async () => {
    let onFile = false
    stubFetch({
      [ME]: () => me(onFile),
      [ADDRESS]: () => {
        onFile = true
        return saved()
      },
    })
    renderRoute('/address')
    const user = userEvent.setup()
    await fillIn(user)
    await send(user)
    await screen.findByRole('heading', { name: 'Thank you!' })

    await user.click(
      screen.getByRole('button', { name: 'Send a different address' }),
    )

    const line1 = await screen.findByLabelText('Street address')
    expect(line1).toHaveValue('')
    expect(line1).toHaveFocus()
    expect(screen.getByLabelText('City')).toHaveValue('')
    expect(
      await screen.findByText(
        'We already have an address for you. Send a new one only if it has changed.',
      ),
    ).toBeInTheDocument()
  })

  it.each([
    ['a server error', 500],
    ['a reset link', 401],
  ])(
    'still thanks the household when the refresh after saving hits %s',
    async (_name, status) => {
      let saves = 0
      stubFetch({
        [ME]: () =>
          saves === 0 ? me() : Response.json({ detail: 'x' }, { status }),
        [ADDRESS]: () => {
          saves += 1
          return saved()
        },
      })
      renderRoute('/address')
      const user = userEvent.setup()
      await fillIn(user)

      await send(user)

      const heading = await screen.findByRole('heading', {
        name: 'Thank you!',
      })
      // Give the failed refetch time to land; the thanks must survive it.
      await waitFor(() => expect(heading).toHaveFocus())
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(
        screen.getByRole('heading', { name: 'Thank you!' }),
      ).toBeInTheDocument()
      expect(
        screen.queryByText(/Couldn't load this page/),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByText('Open the personal link we sent you to continue.'),
      ).not.toBeInTheDocument()
    },
  )

  it('asks for the personal link when the household is not signed in', async () => {
    stubFetch({
      [ME]: () =>
        Response.json({ detail: 'Open your personal link' }, { status: 401 }),
    })
    renderRoute('/address')

    expect(
      await screen.findByText(
        'Open the personal link we sent you to continue.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('Street address')).not.toBeInTheDocument()
  })
})
