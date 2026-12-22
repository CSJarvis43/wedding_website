import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { held } from '@/test/fakeRegistry'
import { stubFetch } from '@/test/stubFetch'

import { NameLookupForm } from './NameLookupForm'

afterEach(() => vi.unstubAllGlobals())

const LOOKUP = '/api/household/lookup'
const signedIn = () => new Response(null, { status: 204 })

function setup(lookup: () => Response | Promise<Response> = signedIn) {
  const fetchMock = stubFetch({ [LOOKUP]: lookup })
  const onRecognized = vi.fn(() => Promise.resolve())
  const queryClient = new QueryClient()
  const view = render(
    <QueryClientProvider client={queryClient}>
      <NameLookupForm onRecognized={onRecognized} />
    </QueryClientProvider>,
  )
  const sent = () =>
    fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
  const user = userEvent.setup()
  return { ...view, user, sent, onRecognized, queryClient }
}

const firstName = () => screen.getByRole('textbox', { name: 'First name' })
const lastName = () => screen.getByRole('textbox', { name: 'Last name' })
const findMe = () => screen.getByRole('button', { name: 'Find me' })

async function typeName(user: ReturnType<typeof userEvent.setup>) {
  await user.type(firstName(), '  Jane ')
  await user.type(lastName(), ' Doe  ')
}

describe('the name lookup', () => {
  it('lets the browser fill in the names, up to 100 letters', () => {
    setup()

    expect(firstName()).toHaveAttribute('autocomplete', 'given-name')
    expect(lastName()).toHaveAttribute('autocomplete', 'family-name')
    expect(firstName()).toHaveAttribute('maxlength', '100')
    expect(lastName()).toHaveAttribute('maxlength', '100')
  })

  it('sends nothing and marks both fields when they are empty', async () => {
    const { user, sent } = setup()
    await user.type(firstName(), '   ')

    await user.click(findMe())

    expect(firstName()).toHaveAccessibleDescription('Enter your first name.')
    expect(firstName()).toHaveAttribute('aria-invalid', 'true')
    expect(lastName()).toHaveAccessibleDescription('Enter your last name.')
    expect(lastName()).toHaveAttribute('aria-invalid', 'true')
    expect(firstName()).toHaveFocus()
    expect(sent()).toEqual([])

    await user.type(firstName(), 'Jane')
    expect(firstName()).not.toHaveAttribute('aria-invalid')
  })

  it('sends the trimmed names and says who it is, keeping them out of the caches', async () => {
    const { user, sent, onRecognized, queryClient } = setup()
    await typeName(user)

    await user.click(findMe())

    await waitFor(() => expect(onRecognized).toHaveBeenCalledOnce())
    expect(sent()).toEqual([{ first_name: 'Jane', last_name: 'Doe' }])
    expect(queryClient.getMutationCache().getAll()).toEqual([])
    expect(queryClient.getQueryCache().getAll()).toEqual([])
  })

  it('sends once for two clicks in one tick', async () => {
    const post = held()
    const { user, sent } = setup(post.reply)
    await typeName(user)
    const button = findMe()

    act(() => {
      fireEvent.click(button)
      fireEvent.click(button)
    })

    const looking = screen.getByRole('button', { name: 'Looking…' })
    expect(looking).toHaveAttribute('aria-disabled', 'true')
    expect(looking).not.toHaveAttribute('disabled')
    expect(sent()).toHaveLength(1)
    await act(async () => post.release(signedIn()))
  })
})
