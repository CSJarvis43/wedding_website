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
      <NameLookupForm intro="Who are you?" onRecognized={onRecognized} />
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

const choices = () =>
  Response.json({
    choices: [
      { id: 3, display_name: 'The Doe Family' },
      { id: 4, display_name: 'Jane Doe and Guest' },
    ],
  })

async function getChoices(replies: (() => Response | Promise<Response>)[]) {
  let call = 0
  const view = setup(() => replies[call++]())
  await typeName(view.user)
  await view.user.click(findMe())
  await screen.findByRole('group', { name: 'Which household are you in?' })
  return view
}

const radio = (name: string) => screen.getByRole('radio', { name })
const button = (name: string) => screen.getByRole('button', { name })

describe('several matching households', () => {
  it('asks which one, starting on the first', async () => {
    const { onRecognized } = await getChoices([choices])

    expect(radio('The Doe Family')).not.toBeChecked()
    expect(radio('Jane Doe and Guest')).not.toBeChecked()
    await waitFor(() => expect(radio('The Doe Family')).toHaveFocus())
    expect(onRecognized).not.toHaveBeenCalled()
  })

  it('is ready for the arrow keys', async () => {
    const { user } = await getChoices([choices])
    await waitFor(() => expect(radio('The Doe Family')).toHaveFocus())

    expect(radio('The Doe Family')).toHaveAttribute('tabindex', '0')
    await user.keyboard('{ArrowDown}')

    expect(radio('Jane Doe and Guest')).toBeChecked()
    expect(radio('Jane Doe and Guest')).toHaveFocus()
  })

  // Browsers report focus lost when a focused field is removed, and Base UI's dialog then takes
  // the focus itself, now and a frame later. jsdom reports nothing, so look when it would.
  it('never lets go of the focus while the names give way to the choices', async () => {
    const lost: boolean[] = []
    const observer = new MutationObserver(() =>
      lost.push(document.activeElement === document.body),
    )
    const { user } = setup(choices)
    await typeName(user)
    observer.observe(document.body, { childList: true, subtree: true })

    await user.keyboard('{Enter}')

    await waitFor(() => expect(radio('The Doe Family')).toHaveFocus())
    observer.disconnect()
    expect(lost).not.toContain(true)
  })

  it('sends nothing until one is chosen, then sends the choice', async () => {
    const { user, sent, onRecognized, queryClient } = await getChoices([
      choices,
      signedIn,
    ])

    await user.click(button('Continue'))

    expect(screen.getByRole('alert')).toHaveTextContent('Choose your household')
    expect(sent()).toHaveLength(1)

    await user.click(radio('Jane Doe and Guest'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await user.click(button('Continue'))

    await waitFor(() => expect(onRecognized).toHaveBeenCalledOnce())
    expect(sent()[1]).toEqual({
      first_name: 'Jane',
      last_name: 'Doe',
      household_id: 4,
    })
    expect(queryClient.getMutationCache().getAll()).toEqual([])
  })

  it('goes back to the names, as typed, on "That\'s not me"', async () => {
    const { user, sent } = await getChoices([choices, signedIn])

    await user.click(button("That's not me"))

    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(firstName()).toHaveValue('  Jane ')
    expect(lastName()).toHaveValue(' Doe  ')
    expect(firstName()).toHaveFocus()
    await user.click(findMe())
    await waitFor(() => expect(sent()).toHaveLength(2))
    expect(sent()[1]).not.toHaveProperty('household_id')
  })
})

const refused = (status: number, detail: unknown) => () =>
  Response.json({ detail }, { status })
const NOT_FOUND = "We couldn't find you. Please contact the couple."

describe('a lookup that does not sign in', () => {
  it.each([
    ['no match', refused(404, NOT_FOUND), NOT_FOUND],
    [
      'too many tries',
      refused(429, 'Too many attempts. Try again later.'),
      'Too many attempts. Please try again later.',
    ],
    ['invalid names', refused(422, []), 'Check both names and try again.'],
    [
      'a server error',
      refused(500, 'nope'),
      'Something went wrong. Try again.',
    ],
    [
      'no network',
      () => Promise.reject(new TypeError('Failed to fetch')),
      'Something went wrong. Try again.',
    ],
  ])('explains %s and keeps the names', async (_name, reply, message) => {
    const { user, onRecognized } = setup(reply)
    await typeName(user)

    await user.click(findMe())

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(firstName()).toHaveValue('  Jane ')
    expect(findMe()).not.toHaveAttribute('aria-disabled', 'true')
    expect(onRecognized).not.toHaveBeenCalled()
  })

  it('drops the message while trying again', async () => {
    const post = held()
    let call = 0
    const { user } = setup(() =>
      call++ === 0 ? refused(500, 'nope')() : post.reply(),
    )
    await typeName(user)
    await user.click(findMe())
    await screen.findByRole('alert')

    await user.click(findMe())

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await act(async () => post.release(signedIn()))
  })

  it('drops the message when a field is then left empty', async () => {
    const { user } = setup(refused(500, 'nope'))
    await typeName(user)
    await user.click(findMe())
    await screen.findByRole('alert')

    await user.clear(firstName())
    await user.click(findMe())

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(firstName()).toHaveAccessibleDescription('Enter your first name.')
  })

  it('explains a refused choice and stays on the choices', async () => {
    const { user } = await getChoices([choices, refused(404, NOT_FOUND)])
    await user.click(radio('The Doe Family'))

    await user.click(button('Continue'))

    expect(await screen.findByRole('alert')).toHaveTextContent(NOT_FOUND)
    expect(radio('The Doe Family')).toBeChecked()
  })
})

describe('"That\'s not me" while a choice is on its way', () => {
  it('does nothing, since the choice would still sign them in', async () => {
    const post = held()
    const { user, onRecognized } = await getChoices([choices, post.reply])
    await user.click(radio('The Doe Family'))
    await user.click(button('Continue'))

    await user.click(button("That's not me"))

    expect(radio('The Doe Family')).toBeChecked()
    await act(async () => post.release(signedIn()))
    await waitFor(() => expect(onRecognized).toHaveBeenCalledOnce())
  })
})

describe('a late answer', () => {
  it('still says who it is after the form has gone', async () => {
    const post = held()
    const { user, onRecognized, unmount } = setup(post.reply)
    await typeName(user)
    await user.click(findMe())

    unmount()
    await act(async () => post.release(signedIn()))

    await waitFor(() => expect(onRecognized).toHaveBeenCalledOnce())
  })
})
