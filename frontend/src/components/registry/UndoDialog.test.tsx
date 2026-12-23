import { onlineManager } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  answer,
  fakeClaim,
  fakeItem,
  fakeRegistry,
  held,
} from '@/test/fakeRegistry'
import { renderRegistry } from '@/test/renderRegistry'

afterEach(() => vi.unstubAllGlobals())

// Two claims on one gift, the later one first, so "latest" can't mean "last in the list".
const twoClaims = () =>
  fakeRegistry({
    items: [fakeItem(1, { desired: 5, claimed: 3 })],
    claims: [fakeClaim(8, 1, 2), fakeClaim(5, 1, 1)],
  })

async function openUndo() {
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Undo' }))
  const dialog = within(await screen.findByRole('dialog'))
  return { user, dialog }
}

const dialogGone = () =>
  waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

const undo = (dialog: ReturnType<typeof within>) =>
  dialog.getByRole('button', { name: 'Undo' })

const LATEST = 'This undoes your latest claim of 2. 1 stays yours.'

describe('undoing a claim', () => {
  it('asks first, naming the gift and which claim goes', async () => {
    const server = twoClaims()
    renderRegistry()

    const { dialog } = await openUndo()

    const title = dialog.getByRole('heading', { name: 'Undo Gift 1?' })
    await waitFor(() => expect(title).toHaveFocus())
    expect(dialog.getByText(LATEST)).toBeInTheDocument()
    expect(server.sent()).toEqual([])
  })

  it('says "stay" when more than one stays', async () => {
    fakeRegistry({
      items: [fakeItem(1, { desired: 5, claimed: 3 })],
      claims: [fakeClaim(5, 1, 2), fakeClaim(8, 1, 1)],
    })
    renderRegistry()

    const { dialog } = await openUndo()

    expect(
      dialog.getByText('This undoes your latest claim of 1. 2 stay yours.'),
    ).toBeInTheDocument()
  })

  it('leaves out which claim when there is only one', async () => {
    fakeRegistry({
      items: [fakeItem(1, { claimed: 1 })],
      claims: [fakeClaim(5, 1, 1)],
    })
    renderRegistry()

    const { dialog } = await openUndo()

    expect(dialog.queryByText(/latest claim/)).not.toBeInTheDocument()
  })

  it('keeps everything on "Keep it" and goes back to Undo', async () => {
    const server = twoClaims()
    renderRegistry()
    const button = await screen.findByRole('button', { name: 'Undo' })
    // A click that gives the button no focus, as in Safari.
    fireEvent.click(button)
    const dialog = within(await screen.findByRole('dialog'))

    await userEvent.click(dialog.getByRole('button', { name: 'Keep it' }))

    await dialogGone()
    await waitFor(() => expect(button).toHaveFocus())
    expect(server.sent()).toEqual([])
  })

  it('deletes the latest claim, refreshes the card and returns to Undo', async () => {
    const server = twoClaims()
    renderRegistry()
    const { user, dialog } = await openUndo()

    await user.click(undo(dialog))

    await dialogGone()
    expect(server.sent()).toEqual([
      ['DELETE', '/api/household/registry/claims/8?household_id=1', undefined],
    ])
    expect(screen.getByText('Yours (1)')).toBeInTheDocument()
    expect(screen.getByText('4 of 5 still needed')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus(),
    )
  })

  it("says so, and stays open, when another household's link has taken over", async () => {
    const server = twoClaims()
    renderRegistry()
    const { user, dialog } = await openUndo()
    server.state.household = 'The Roe Family'
    server.state.remove = () =>
      answer(409, "You're now signed in as another household")

    await user.click(undo(dialog))

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      "You're now signed in as The Roe Family, so nothing was undone.",
    )
    expect(dialog.queryByRole('button', { name: 'Undo' })).toBeNull()
    expect(
      dialog.getByRole('button', { name: 'Back to the registry' }),
    ).toBeInTheDocument()
  })

  it('goes to the claim button once nothing is yours', async () => {
    fakeRegistry({
      items: [fakeItem(1, { claimed: 1 })],
      claims: [fakeClaim(5, 1, 1)],
    })
    renderRegistry()
    const { user, dialog } = await openUndo()

    await user.click(undo(dialog))

    await dialogGone()
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: "I'll get this" }),
      ).toHaveFocus(),
    )
  })

  it('sends one DELETE for two clicks in one tick', async () => {
    const server = twoClaims()
    const remove = held()
    server.state.remove = remove.reply
    renderRegistry()
    const { dialog } = await openUndo()
    const button = undo(dialog)

    act(() => {
      fireEvent.click(button)
      fireEvent.click(button)
    })

    const saving = await dialog.findByRole('button', { name: 'Saving…' })
    expect(saving).toHaveAttribute('aria-disabled', 'true')
    expect(server.sent()).toHaveLength(1)
  })

  const reopenWhileSaving = async () => {
    const server = twoClaims()
    const remove = held()
    server.state.remove = remove.reply
    renderRegistry()
    const first = await openUndo()
    await first.user.click(undo(first.dialog))
    await first.user.click(first.dialog.getByRole('button', { name: 'Close' }))
    await dialogGone()
    const again = await openUndo()
    expect(
      await again.dialog.findByRole('button', { name: 'Saving…' }),
    ).toHaveAttribute('aria-disabled', 'true')
    return { server, remove, ...again }
  }

  it.each([
    ['is saved', new Response(null, { status: 204 })],
    ['finds the claim gone', answer(404)],
  ])('closes a reopened dialog once the undo %s', async (_name, response) => {
    const { server, remove } = await reopenWhileSaving()

    remove.release(response)

    await dialogGone()
    expect(server.sent()).toHaveLength(1)
  })

  it.each([
    [500, 'Something went wrong. Try again.'],
    [401, "You're no longer signed in, so nothing was undone."],
  ])('shows a %i in a reopened dialog', async (status, message) => {
    const { remove, dialog } = await reopenWhileSaving()

    remove.release(answer(status))

    expect(await dialog.findByRole('alert')).toHaveTextContent(message)
  })

  it("leaves another gift's dialog open when a late answer arrives", async () => {
    const server = fakeRegistry({
      items: [fakeItem(1, { claimed: 1 }), fakeItem(2, { claimed: 1 })],
      claims: [fakeClaim(5, 1, 1), fakeClaim(6, 2, 1)],
    })
    const remove = held()
    server.state.remove = remove.reply
    renderRegistry()
    const user = userEvent.setup()
    const buttons = await screen.findAllByRole('button', { name: 'Undo' })
    await user.click(buttons[0])
    let dialog = within(await screen.findByRole('dialog'))
    await user.click(undo(dialog))
    await user.click(dialog.getByRole('button', { name: 'Close' }))
    await dialogGone()
    await user.click(screen.getAllByRole('button', { name: 'Undo' })[1])
    dialog = within(await screen.findByRole('dialog'))

    remove.release(new Response(null, { status: 204 }))
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)))

    expect(
      dialog.getByRole('heading', { name: 'Undo Gift 2?' }),
    ).toBeInTheDocument()
  })

  it.each([
    [401, "You're no longer signed in, so nothing was undone."],
    [
      403,
      "You're signed in to the admin dashboard. Use Mark covered there instead.",
    ],
  ])('on a %i, says why and offers only to close', async (status, message) => {
    const server = twoClaims()
    server.state.remove = () => answer(status, message)
    renderRegistry()
    const { user, dialog } = await openUndo()

    await user.click(undo(dialog))

    expect(await dialog.findByRole('alert')).toHaveTextContent(message)
    expect(
      dialog.queryByRole('button', { name: 'Undo' }),
    ).not.toBeInTheDocument()
    expect(
      dialog.queryByRole('button', { name: 'Keep it' }),
    ).not.toBeInTheDocument()
    await user.click(
      dialog.getByRole('button', { name: 'Back to the registry' }),
    )
    await dialogGone()
  })

  it('asks who is signed in again after a 401', async () => {
    const server = twoClaims()
    server.state.remove = () => answer(401)
    renderRegistry()
    const { user, dialog } = await openUndo()
    const before = server.reads('/me')
    server.state.household = null

    await user.click(undo(dialog))

    await dialog.findByRole('alert')
    await waitFor(() => expect(server.reads('/me')).toBeGreaterThan(before))
    // The page behind no longer shows anything of the household's.
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Undo', hidden: true }),
      ).not.toBeInTheDocument(),
    )
    expect(screen.queryByText(/^Yours/)).not.toBeInTheDocument()
  })

  it('just closes when the claim is already gone', async () => {
    const server = twoClaims()
    renderRegistry()
    const { user, dialog } = await openUndo()
    server.state.remove = () => {
      server.state.claims = [fakeClaim(5, 1, 1)]
      return answer(404, 'Claim not found')
    }

    await user.click(undo(dialog))

    await dialogGone()
    expect(screen.getByText('Yours (1)')).toBeInTheDocument()
  })

  it('stays after a server error, still about the same claim', async () => {
    const server = twoClaims()
    renderRegistry()
    const { user, dialog } = await openUndo()
    server.state.remove = () => {
      // Saved, but the answer was lost.
      server.state.claims = [fakeClaim(5, 1, 1)]
      return answer(500)
    }

    await user.click(undo(dialog))

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'Something went wrong. Try again.',
    )
    expect(screen.getByText('Yours (1)')).toBeInTheDocument()
    expect(dialog.getByText(LATEST)).toBeInTheDocument()
    expect(undo(dialog)).toBeInTheDocument()
  })
})

describe('an admin session that starts while the undo dialog is open', () => {
  it('replaces the question, quantities and all, with the admin message', async () => {
    const server = twoClaims()
    const queryClient = renderRegistry()
    const { dialog } = await openUndo()
    expect(dialog.getByText(LATEST)).toBeInTheDocument()

    server.state.hidden = true
    await act(() => queryClient.refetchQueries({ queryKey: ['household'] }))

    expect(
      await dialog.findByText(
        "You're signed in to the admin dashboard. Use Mark covered there instead.",
      ),
    ).toBeInTheDocument()
    expect(dialog.queryByText(/claim of|yours/)).not.toBeInTheDocument()
    expect(
      dialog.queryByRole('button', { name: 'Undo' }),
    ).not.toBeInTheDocument()
    expect(server.sent()).toEqual([])
  })
})

describe('while offline', () => {
  afterEach(() => onlineManager.setOnline(true))

  it('fails at once, and nothing is sent later', async () => {
    const server = twoClaims()
    server.state.remove = () => Promise.reject(new TypeError('Failed to fetch'))
    renderRegistry()
    const { user, dialog } = await openUndo()
    onlineManager.setOnline(false)

    await user.click(undo(dialog))

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'Something went wrong. Try again.',
    )
    await user.click(dialog.getByRole('button', { name: 'Close' }))
    await dialogGone()
    await act(async () => {
      onlineManager.setOnline(true)
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
    expect(server.sent()).toHaveLength(1)
  })
})
