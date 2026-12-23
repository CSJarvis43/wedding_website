import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AddressFields } from '@/lib/addressRules'
import { historyPage } from '../../test/history'
import { renderRoute } from '@/test/renderRoute'
import { stubFetch } from '@/test/stubFetch'
import { stubMatchMedia } from '@/test/stubMatchMedia'

// The guest's form and the admin's, given the same input: both must reject the same things
// with the same words, and send the same body.

const GOOD: AddressFields = {
  line1: '123 Example St',
  line2: '',
  city: 'Anytown',
  state: 'CO',
  zip: '80513',
}

const BLANK: AddressFields = {
  line1: '',
  line2: '',
  city: '',
  state: '',
  zip: '',
}

const LABELS = {
  line1: 'Street address',
  line2: /Apartment, suite or unit/,
  city: 'City',
  state: 'State',
  zip: 'ZIP code',
} as const

const ZIP_ERROR = 'Enter a ZIP like 80513 or 80513-1234.'
const MISSING = {
  line1: 'Enter your street address.',
  line2: '',
  city: 'Enter your city.',
  state: 'Choose your state.',
  zip: ZIP_ERROR,
}
const NONE = { line1: '', line2: '', city: '', state: '', zip: '' }

const FORMS = {
  guest: {
    path: '/address',
    url: '/api/household/address',
    open: async () => {},
    submit: 'Send address',
  },
  admin: {
    path: '/admin/households/7',
    url: '/api/admin/households/7/address',
    open: async (user: ReturnType<typeof userEvent.setup>) =>
      user.click(await screen.findByRole('button', { name: 'Enter address' })),
    submit: 'Save address',
  },
}

// Fills in one form and submits it. Returns each field's error, and the body sent if any.
async function outcome(form: keyof typeof FORMS, values: AddressFields) {
  const { path, url, open, submit } = FORMS[form]
  const fetchMock = stubFetch({
    '/api/household/me': () =>
      Response.json({ id: 1, display_name: 'Jane Doe', has_address: false }),
    '/api/admin/me': () => Response.json({ email: 'admin@example.com' }),
    '/api/admin/households/7': () =>
      Response.json({
        id: 7,
        display_name: 'Jane Doe',
        plus_one_allowance: 0,
        guests: [],
        address: null,
        address_submitted_at: null,
        links: {},
      }),
    [url]: () => new Promise<Response>(() => {}),
    '/api/admin/households/7/history': () => historyPage(),
  })
  renderRoute(path)
  const user = userEvent.setup()
  await open(user)

  await screen.findByLabelText(LABELS.line1)
  for (const field of ['line1', 'line2', 'city', 'zip'] as const) {
    if (values[field]) {
      await user.type(screen.getByLabelText(LABELS[field]), values[field])
    }
  }
  if (values.state) {
    await user.selectOptions(screen.getByLabelText('State'), values.state)
  }
  await user.click(screen.getByRole('button', { name: submit }))

  const sent = () => fetchMock.mock.calls.filter(([to]) => to === url)
  const errors = { ...NONE }
  for (const field of Object.keys(LABELS) as (keyof typeof LABELS)[]) {
    const described = screen
      .getByLabelText(LABELS[field])
      .getAttribute('aria-describedby')
    errors[field] = described
      ? (document.getElementById(described)?.textContent ?? '')
      : ''
  }
  // A valid form's request goes out a tick after the submit.
  if (Object.values(errors).every((error) => !error)) {
    await waitFor(() => expect(sent()).toHaveLength(1))
  }
  const [call] = sent()
  // The guest's page also names the household it shows; the admin's URL does that.
  const body = call
    ? (JSON.parse(call[1]?.body as string) as Record<string, unknown>)
    : null
  delete body?.household_id
  return { errors, body }
}

beforeEach(() => {
  stubMatchMedia()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the guest and admin address forms', () => {
  it.each([
    ['everything blank', BLANK, MISSING, null],
    [
      'only spaces',
      { line1: '  ', line2: ' ', city: '  ', state: '', zip: ' ' },
      MISSING,
      null,
    ],
    [
      'a four-digit ZIP',
      { ...GOOD, zip: '8051' },
      { ...NONE, zip: ZIP_ERROR },
      null,
    ],
    [
      'a city of 61 characters',
      { ...GOOD, city: 'a'.repeat(61) },
      { ...NONE, city: 'City must be 60 characters or fewer.' },
      null,
    ],
    [
      'a zero-width character',
      { ...GOOD, line1: '123 Example\u200b St' },
      { ...NONE, line1: "Street address has a character we can't use." },
      null,
    ],
    [
      'a valid address with spaces around it',
      {
        line1: '  123 Example St ',
        line2: ' Apt 4 ',
        city: ' Anytown ',
        state: 'CO',
        zip: ' 80513 ',
      },
      NONE,
      { ...GOOD, line2: 'Apt 4' },
    ],
  ])('treat %s the same way', async (_name, values, errors, body) => {
    const guest = await outcome('guest', values)
    cleanup()
    vi.unstubAllGlobals()
    stubMatchMedia()
    const admin = await outcome('admin', values)

    expect(guest).toEqual({ errors, body })
    expect(admin).toEqual(guest)
  })
})
