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
      ['DELETE', '/api/household/registry/claims/8', undefined],
    ])
    expect(screen.getByText('Yours (1)')).toBeInTheDocument()
    expect(screen.getByText('4 of 5 still needed')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus(),
    )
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

  it('stays unavailable in a reopened dialog, which a late answer leaves open', async () => {
    const server = twoClaims()
    const remove = held()
    server.state.remove = remove.reply
    renderRegistry()
    const { user, dialog } = await openUndo()
    await user.click(undo(dialog))
    await user.click(dialog.getByRole('button', { name: 'Close' }))
    await dialogGone()

    const again = await openUndo()
    expect(
      await again.dialog.findByRole('button', { name: 'Saving…' }),
    ).toHaveAttribute('aria-disabled', 'true')

    remove.release(new Response(null, { status: 204 }))
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)))

    expect(screen.getByRole('dialog')).toBeInTheDocument()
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
    server.state.me = () => answer(401)

    await user.click(undo(dialog))

    await dialog.findByRole('alert')
    await waitFor(() => expect(server.reads('/me')).toBeGreaterThan(before))
    expect(
      await screen.findByText(/open the personal link/),
    ).toBeInTheDocument()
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
