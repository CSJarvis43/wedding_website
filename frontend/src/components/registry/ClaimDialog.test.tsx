import { focusManager, onlineManager } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  answer,
  DOE,
  fakeClaim,
  fakeItem,
  fakeRegistry,
  held,
} from '@/test/fakeRegistry'
import { renderRegistry } from '@/test/renderRegistry'

afterEach(() => vi.unstubAllGlobals())

const REVEAL =
  "The couple will see it's covered, but not who it's from, until the wedding day."

async function openClaim(button = "I'll get this") {
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: button }))
  const dialog = within(await screen.findByRole('dialog'))
  return { user, dialog }
}

const confirm = (dialog: ReturnType<typeof within>) =>
  dialog.findByRole('button', { name: "Yes, I'll get this" })

describe('claiming a gift', () => {
  it('offers a signed-out guest the claim button too', async () => {
    const server = fakeRegistry()
    server.state.household = null
    renderRegistry()

    await waitFor(() => expect(server.reads('/me')).toBe(1))
    expect(
      await screen.findByRole('button', { name: "I'll get this" }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/personal link/)).not.toBeInTheDocument()
  })

  it('offers one only while some are left, worded by what is yours', async () => {
    fakeRegistry({
      items: [
        fakeItem(1, { desired: 4, claimed: 1 }),
        fakeItem(2, { claimed: 1 }),
      ],
      claims: [{ id: 5, item_id: 1, quantity: 1, created_at: 'x' }],
    })
    renderRegistry()

    expect(
      await screen.findByRole('button', { name: 'Get another' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: "I'll get this" }),
    ).not.toBeInTheDocument()
  })

  it('confirms the gift, who is claiming and what the couple will see', async () => {
    const server = fakeRegistry()
    renderRegistry()
    const { dialog } = await openClaim()

    expect(dialog.getByRole('heading', { name: 'Gift 1' })).toBeInTheDocument()
    expect(
      await dialog.findByText('Claiming as The Doe Family'),
    ).toBeInTheDocument()
    expect(dialog.getByText(REVEAL)).toBeInTheDocument()
    // One left: nothing to pick.
    expect(dialog.queryByText('How many?')).not.toBeInTheDocument()
    await waitFor(() =>
      expect(dialog.getByRole('heading', { name: 'Gift 1' })).toHaveFocus(),
    )
    expect(server.sent()).toEqual([])
  })

  it('asks /me again when the dialog opens', async () => {
    const server = fakeRegistry()
    renderRegistry()
    await screen.findByRole('button', { name: "I'll get this" })
    expect(server.reads('/me')).toBe(1)

    await openClaim()

    await waitFor(() => expect(server.reads('/me')).toBe(2))
  })

  it('picks a quantity between one and the number left, then posts it', async () => {
    const server = fakeRegistry({
      items: [fakeItem(1, { desired: 4, claimed: 1 })],
    })
    renderRegistry()
    const { user, dialog } = await openClaim()
    const fewer = await dialog.findByRole('button', { name: 'One fewer' })
    const more = dialog.getByRole('button', { name: 'One more' })

    expect(dialog.getByText('How many?')).toBeInTheDocument()
    expect(dialog.getByText('3 still needed')).toBeInTheDocument()
    expect(fewer).toHaveAttribute('aria-disabled', 'true')
    await user.click(fewer)
    expect(dialog.getByText('1')).toHaveAttribute('aria-live', 'polite')

    await user.click(more)
    await user.click(more)
    expect(dialog.getByText('3')).toBeInTheDocument()
    expect(more).toHaveAttribute('aria-disabled', 'true')
    await user.click(more)
    await user.click(fewer)

    await user.click(await confirm(dialog))

    await dialog.findByRole('heading', { name: 'Thank you!' })
    expect(server.sent()).toEqual([
      [
        'POST',
        '/api/household/registry/claims',
        { item_id: 1, quantity: 2, household_id: 1 },
      ],
    ])
  })

  it('says who is now signed in when another link took over, and claims nothing', async () => {
    const server = fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()
    await dialog.findByText(`Claiming as ${DOE}`)
    // A second tab opened another household's link: the cookie changed, this page didn't.
    server.state.household = 'The Roe Family'
    server.state.post = () =>
      answer(409, "You're now signed in as another household")

    await user.click(await confirm(dialog))

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      "You're now signed in as The Roe Family. Check that's right, then try again.",
    )
    expect(dialog.getByText('Claiming as The Roe Family')).toBeInTheDocument()
    expect(server.sent()).toEqual([
      [
        'POST',
        '/api/household/registry/claims',
        { item_id: 1, quantity: 1, household_id: 1 },
      ],
    ])
  })

  const lost = () => Promise.reject(new TypeError('Failed to fetch'))
  const UNSURE = "We couldn't tell if that saved. Check before trying again."

  it('thanks the guest when the claim saved but its answer was lost', async () => {
    const server = fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()
    await dialog.findByText(`Claiming as ${DOE}`)
    server.state.post = () => {
      server.state.claims = [fakeClaim(9, 1, 1)]
      return lost()
    }

    await user.click(await confirm(dialog))

    await dialog.findByRole('heading', { name: 'Thank you!' })
    expect(server.sent()).toHaveLength(1)
  })

  it("does not take another household's claim for this one", async () => {
    const server = fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()
    await dialog.findByText(`Claiming as ${DOE}`)
    server.state.post = () => {
      // A second household's link takes over the cookie, and it has such a claim already.
      server.state.claims = [fakeClaim(9, 1, 1)]
      server.state.me = () =>
        Response.json({
          id: 2,
          display_name: 'The Roe Family',
          has_address: false,
        })
      return lost()
    }

    await user.click(await confirm(dialog))

    expect(await dialog.findByRole('alert')).toHaveTextContent(UNSURE)
    expect(dialog.queryByRole('heading', { name: 'Thank you!' })).toBeNull()
  })

  it('says it cannot tell when the claim and the check both fail', async () => {
    const server = fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()
    await dialog.findByText(`Claiming as ${DOE}`)
    server.state.post = () => {
      vi.stubGlobal('fetch', lost)
      return lost()
    }

    await user.click(await confirm(dialog))

    expect(await dialog.findByRole('alert')).toHaveTextContent(UNSURE)
  })

  it('thanks the guest, links to the store and marks the card', async () => {
    fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()

    await user.click(await confirm(dialog))

    const title = await dialog.findByRole('heading', { name: 'Thank you!' })
    await waitFor(() => expect(title).toHaveFocus())
    const store = dialog.getByRole('link', { name: 'Go to store' })
    expect(store).toHaveAttribute('href', 'https://store.example.com/gift')
    expect(store).toHaveAttribute('target', '_blank')
    expect(store).toHaveAttribute('rel', 'noopener noreferrer')
    // The counts were refreshed before Done appeared.
    expect(screen.getByText('Yours (1)')).toBeInTheDocument()

    await user.click(
      dialog.getByRole('button', { name: 'Back to the registry' }),
    )
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    )
  })

  it('has no store link for an address that is not http(s)', async () => {
    fakeRegistry({
      items: [fakeItem(1, { store_url: 'javascript:alert(1)' })],
    })
    renderRegistry()
    const { user, dialog } = await openClaim()

    await user.click(await confirm(dialog))

    await dialog.findByRole('heading', { name: 'Thank you!' })
    expect(dialog.queryByRole('link')).not.toBeInTheDocument()
  })

  it('stays done when asking who is signed in fails afterwards', async () => {
    const server = fakeRegistry()
    const queryClient = renderRegistry()
    const { user, dialog } = await openClaim()
    await user.click(await confirm(dialog))
    await dialog.findByRole('heading', { name: 'Thank you!' })

    server.state.me = () => answer(500)
    await queryClient.refetchQueries({ queryKey: ['household', 'me'] })
    await new Promise((resolve) => setTimeout(resolve, 10))

    expect(
      dialog.getByRole('heading', { name: 'Thank you!' }),
    ).toBeInTheDocument()
  })

  it('closes on Cancel without claiming, and starts clean next time', async () => {
    const server = fakeRegistry({ items: [fakeItem(1, { desired: 3 })] })
    renderRegistry()
    const { user, dialog } = await openClaim()
    await user.click(await dialog.findByRole('button', { name: 'One more' }))

    await user.click(dialog.getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    )
    expect(server.sent()).toEqual([])

    const again = await openClaim()
    expect(await again.dialog.findByText('1')).toBeInTheDocument()
  })

  it('offers to try again when asking who is signed in fails', async () => {
    const server = fakeRegistry()
    renderRegistry()
    await screen.findByRole('button', { name: "I'll get this" })
    server.state.me = () => answer(500)
    const { user, dialog } = await openClaim()

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'Something went wrong. Try again.',
    )
    expect(
      dialog.queryByRole('button', { name: "Yes, I'll get this" }),
    ).not.toBeInTheDocument()

    server.state.me = null
    await user.click(dialog.getByRole('button', { name: 'Try again' }))

    expect(await confirm(dialog)).toBeInTheDocument()
  })
})

const ADMIN =
  "You're signed in to the admin dashboard. Use Mark covered there instead."
const BLOCKED =
  "We couldn't sign you in on this browser. Please open your personal link."

const lookupTitle = (dialog: ReturnType<typeof within>) =>
  dialog.findByRole('heading', { name: 'First, who are you?' })

const noClaimButton = (dialog: ReturnType<typeof within>) =>
  expect(
    dialog.queryByRole('button', { name: "Yes, I'll get this" }),
  ).not.toBeInTheDocument()

describe('a refused claim', () => {
  it('lowers the picker to the number left and keeps claiming possible', async () => {
    const server = fakeRegistry({ items: [fakeItem(1, { desired: 3 })] })
    renderRegistry()
    const { user, dialog } = await openClaim()
    await user.click(await dialog.findByRole('button', { name: 'One more' }))
    server.state.post = () => answer(409, 'Only 1 left')

    await user.click(await confirm(dialog))

    expect(await dialog.findByRole('alert')).toHaveTextContent('Only 1 left')
    expect(dialog.queryByText('How many?')).not.toBeInTheDocument()

    server.state.post = null
    await user.click(await confirm(dialog))

    await dialog.findByRole('heading', { name: 'Thank you!' })
    expect(server.sent().map(([, , body]) => body.quantity)).toEqual([2, 1])
  })

  it('clamps the quantity when fewer are left than were picked', async () => {
    const server = fakeRegistry({ items: [fakeItem(1, { desired: 5 })] })
    renderRegistry()
    const { user, dialog } = await openClaim()
    const more = await dialog.findByRole('button', { name: 'One more' })
    await user.click(more)
    await user.click(more)
    server.state.post = () => answer(409, 'Only 2 left')

    await user.click(await confirm(dialog))

    expect(await dialog.findByText('2 still needed')).toBeInTheDocument()
    expect(dialog.getByText('2')).toHaveAttribute('aria-live', 'polite')
  })

  it('takes the claim button away when none are left', async () => {
    const server = fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()
    server.state.post = () => answer(409, 'Only 0 left')

    await user.click(await confirm(dialog))

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'Someone else got there first. This gift is covered.',
    )
    noClaimButton(dialog)
    await waitFor(() =>
      expect(dialog.getByRole('heading', { name: 'Gift 1' })).toHaveFocus(),
    )
    await user.click(
      dialog.getByRole('button', { name: 'Back to the registry' }),
    )
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    )
  })

  it('says so when the gift is gone', async () => {
    const server = fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()
    server.state.post = () => answer(404, 'Item not found')

    await user.click(await confirm(dialog))

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'This gift is no longer on the registry.',
    )
    noClaimButton(dialog)
  })

  it('refreshes claims and gifts after a server error, and allows a retry', async () => {
    const server = fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()
    const claimsRead = server.reads('/claims')
    const itemsRead = server.reads('/items')
    server.state.post = () => answer(500)

    await user.click(await confirm(dialog))

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'Something went wrong. Try again.',
    )
    expect(server.reads('/claims')).toBeGreaterThan(claimsRead)
    expect(server.reads('/items')).toBeGreaterThan(itemsRead)
    expect(await confirm(dialog)).toBeInTheDocument()
  })

  it('explains an admin session that started mid-dialog, on the page too', async () => {
    const server = fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()
    server.state.post = () => {
      server.state.hidden = true
      return answer(403, ADMIN)
    }

    await user.click(await confirm(dialog))

    expect(await dialog.findByText(ADMIN)).toBeInTheDocument()
    noClaimButton(dialog)
    expect(screen.getByText(/so claims are hidden here/)).toBeInTheDocument()
  })

  it('tells an admin browser at once, keeping the claim button on the card', async () => {
    const server = fakeRegistry({ items: [fakeItem(1, { desired: 3 })] })
    server.state.hidden = true
    renderRegistry()
    await screen.findByText(/so claims are hidden here/)

    const { dialog } = await openClaim()

    // An alert, so a screen reader says it even though focus is on the title.
    expect(await dialog.findByRole('alert')).toHaveTextContent(ADMIN)
    expect(dialog.queryByText('How many?')).not.toBeInTheDocument()
    noClaimButton(dialog)
    expect(server.sent()).toEqual([])
  })

  it('shows the name lookup on a 401, also while asking who is there again', async () => {
    const server = fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()
    server.state.post = () => {
      // /me never answers, so it stays in the middle of asking.
      server.state.me = () => new Promise<Response>(() => {})
      return answer(401)
    }

    await user.click(await confirm(dialog))

    expect(await lookupTitle(dialog)).toBeInTheDocument()
    expect(dialog.queryByRole('alert')).not.toBeInTheDocument()
    noClaimButton(dialog)
  })

  it('shows the name lookup when the sign-in was gone by the time the dialog asked', async () => {
    const server = fakeRegistry()
    renderRegistry()
    await screen.findByRole('button', { name: "I'll get this" })
    server.state.household = null

    const { dialog } = await openClaim()

    expect(await lookupTitle(dialog)).toBeInTheDocument()
    noClaimButton(dialog)
    expect(server.sent()).toEqual([])
  })
})

const created = () => Response.json({}, { status: 201 })

const dialogGone = () =>
  waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

describe('a claim in flight', () => {
  it('is sent once for two clicks in one tick', async () => {
    const server = fakeRegistry()
    const post = held()
    server.state.post = post.reply
    renderRegistry()
    const { dialog } = await openClaim()
    const button = await confirm(dialog)

    act(() => {
      fireEvent.click(button)
      fireEvent.click(button)
    })

    const saving = await dialog.findByRole('button', { name: 'Saving…' })
    expect(saving).toHaveAttribute('aria-disabled', 'true')
    // Still focusable, so a keyboard user isn't dropped out of the dialog.
    expect(saving).not.toHaveAttribute('disabled')
    expect(server.sent()).toHaveLength(1)
  })

  it('can be sent again after it fails', async () => {
    const server = fakeRegistry()
    server.state.post = () => answer(500)
    renderRegistry()
    const { user, dialog } = await openClaim()
    await user.click(await confirm(dialog))
    await dialog.findByRole('alert')

    await user.click(await confirm(dialog))

    await waitFor(() => expect(server.sent()).toHaveLength(2))
  })

  it('updates the card, and opens nothing, when closed before the answer', async () => {
    const server = fakeRegistry()
    const post = held()
    server.state.post = post.reply
    renderRegistry()
    const { user, dialog } = await openClaim()
    await user.click(await confirm(dialog))
    await user.click(dialog.getByRole('button', { name: 'Close' }))
    await dialogGone()

    server.state.claims = [fakeClaim(9, 1, 1)]
    post.release(created())

    expect(await screen.findByText('Yours (1)')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('stays unavailable in a reopened dialog', async () => {
    const server = fakeRegistry({ items: [fakeItem(1, { desired: 3 })] })
    const post = held()
    server.state.post = post.reply
    renderRegistry()
    const { user, dialog } = await openClaim()
    await user.click(await confirm(dialog))
    await user.click(dialog.getByRole('button', { name: 'Close' }))
    await dialogGone()

    const again = await openClaim()

    const saving = await again.dialog.findByRole('button', { name: 'Saving…' })
    expect(saving).toHaveAttribute('aria-disabled', 'true')
    await again.user.click(saving)
    expect(server.sent()).toHaveLength(1)
  })
})

const heading = (name: string, level: number) =>
  screen.getByRole('heading', { level, name })

describe('focus after the claim dialog', () => {
  it('goes to the claim button, even where clicking it gave it no focus', async () => {
    fakeRegistry()
    renderRegistry()
    const button = await screen.findByRole('button', { name: "I'll get this" })
    // As in Safari: the click doesn't focus the button, so there's nothing to "go back" to.
    fireEvent.click(button)
    await screen.findByRole('dialog')

    await userEvent.keyboard('{Escape}')

    await dialogGone()
    await waitFor(() => expect(button).toHaveFocus())
  })

  it('goes to Undo after claiming the last one', async () => {
    fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()
    await user.click(await confirm(dialog))
    await dialog.findByRole('heading', { name: 'Thank you!' })

    await user.click(
      dialog.getByRole('button', { name: 'Back to the registry' }),
    )

    await dialogGone()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus(),
    )
  })

  it('goes to the card heading when someone else took the last one', async () => {
    const server = fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()
    server.state.post = () => {
      server.state.items = [fakeItem(1, { claimed: 1 })]
      return answer(409, 'Only 0 left')
    }
    await user.click(await confirm(dialog))
    await dialog.findByRole('alert')

    await user.click(
      dialog.getByRole('button', { name: 'Back to the registry' }),
    )

    await dialogGone()
    await waitFor(() => expect(heading('Gift 1', 2)).toHaveFocus())
  })

  it('moves to the card heading when a late answer removes the button', async () => {
    const server = fakeRegistry()
    const post = held()
    server.state.post = post.reply
    renderRegistry()
    const { user, dialog } = await openClaim()
    await user.click(await confirm(dialog))
    await user.click(dialog.getByRole('button', { name: 'Close' }))
    await dialogGone()
    const button = screen.getByRole('button', { name: "I'll get this" })
    await waitFor(() => expect(button).toHaveFocus())

    server.state.items = [fakeItem(1, { claimed: 1 })]
    post.release(created())

    await waitFor(() => expect(button).not.toBeInTheDocument())
    await waitFor(() => expect(heading('Gift 1', 2)).toHaveFocus())
  })

  it('leaves focus alone once the guest has clicked elsewhere', async () => {
    const server = fakeRegistry()
    const post = held()
    server.state.post = post.reply
    renderRegistry()
    const { user, dialog } = await openClaim()
    await user.click(await confirm(dialog))
    await user.click(dialog.getByRole('button', { name: 'Close' }))
    await dialogGone()
    const button = screen.getByRole('button', { name: "I'll get this" })
    await waitFor(() => expect(button).toHaveFocus())

    // On blank space, which in jsdom leaves focus where it was.
    fireEvent.pointerDown(document.body)
    server.state.items = [fakeItem(1, { claimed: 1 })]
    post.release(created())
    await waitFor(() => expect(button).not.toBeInTheDocument())

    expect(heading('Gift 1', 2)).not.toHaveFocus()
  })

  it('goes to the page title when the card is gone', async () => {
    const server = fakeRegistry({ items: [fakeItem(1), fakeItem(2)] })
    renderRegistry()
    await screen.findByText('Gift 2')
    const user = userEvent.setup()
    await user.click(
      screen.getAllByRole('button', { name: "I'll get this" })[0],
    )
    const dialog = within(await screen.findByRole('dialog'))
    server.state.post = () => {
      server.state.items = [fakeItem(2)]
      return answer(404, 'Item not found')
    }
    await user.click(await confirm(dialog))
    await dialog.findByText('This gift is no longer on the registry.')

    await user.click(
      dialog.getByRole('button', { name: 'Back to the registry' }),
    )

    await dialogGone()
    await waitFor(() => expect(heading('Registry', 1)).toHaveFocus())
  })
})

const reopenWhileSaving = async (desired: number) => {
  const server = fakeRegistry({ items: [fakeItem(1, { desired })] })
  const post = held()
  server.state.post = post.reply
  renderRegistry()
  const first = await openClaim()
  await first.user.click(await confirm(first.dialog))
  await first.user.click(first.dialog.getByRole('button', { name: 'Close' }))
  await dialogGone()
  const again = await openClaim()
  await again.dialog.findByRole('button', { name: 'Saving…' })
  return { server, post, ...again }
}

const covered = (mine: number) =>
  `This gift is covered, and ${mine} of it is yours.`

describe('a dialog reopened while its claim is on the way', () => {
  it.each([1, 3])(
    'says thank you once it is saved, with %i wanted',
    async (n) => {
      const { server, post, dialog } = await reopenWhileSaving(n)

      server.state.items = [fakeItem(1, { desired: n, claimed: 1 })]
      server.state.claims = [fakeClaim(9, 1, 1)]
      post.release(created())

      expect(
        await dialog.findByRole('heading', { name: 'Thank you!' }),
      ).toBeInTheDocument()
      noClaimButton(dialog)
      expect(screen.getByText('Yours (1)')).toBeInTheDocument()
      expect(server.sent()).toHaveLength(1)
    },
  )

  it('handles a refusal as its own, and claims what is left', async () => {
    const { server, post, user, dialog } = await reopenWhileSaving(3)

    post.release(answer(409, 'Only 1 left'))

    expect(await dialog.findByRole('alert')).toHaveTextContent('Only 1 left')
    expect(dialog.queryByText('How many?')).not.toBeInTheDocument()
    server.state.post = null
    await user.click(await confirm(dialog))
    await dialog.findByRole('heading', { name: 'Thank you!' })
    expect(server.sent().map(([, , body]) => body.quantity)).toEqual([1, 1])
  })

  it.each([
    [500, 'nope', 'Something went wrong. Try again.'],
    [404, 'nope', 'This gift is no longer on the registry.'],
  ])('shows a %i the same way', async (status, detail, message) => {
    const { post, dialog } = await reopenWhileSaving(1)

    post.release(answer(status, detail))

    expect(await dialog.findByRole('alert')).toHaveTextContent(message)
  })
})

describe('a gift covered by your own claim', () => {
  it('does not say someone else got there first', async () => {
    const server = fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()
    // Saved, but the answer was lost.
    server.state.post = () => {
      server.state.claims = [fakeClaim(9, 1, 1)]
      server.state.items = [fakeItem(1, { claimed: 1 })]
      return answer(500)
    }
    await user.click(await confirm(dialog))

    await dialog.findByRole('heading', { name: 'Thank you!' })
    expect(dialog.queryByText(/Someone else/)).not.toBeInTheDocument()
  })

  it('says how much is yours when the rest went to someone else', async () => {
    const server = fakeRegistry({
      items: [fakeItem(1, { desired: 2, claimed: 1 })],
      claims: [fakeClaim(9, 1, 1)],
    })
    renderRegistry()
    const { user, dialog } = await openClaim('Get another')
    server.state.items = [fakeItem(1, { desired: 2, claimed: 2 })]
    server.state.post = () => answer(409, 'Only 0 left')

    await user.click(await confirm(dialog))

    expect(await dialog.findByText(covered(1))).toBeInTheDocument()
    expect(dialog.queryByText(/Someone else/)).not.toBeInTheDocument()
  })
})

describe('what a claim does to the page', () => {
  it('asks who is signed in again after a 401, and drops what was theirs', async () => {
    const server = fakeRegistry({
      items: [fakeItem(1, { desired: 3, claimed: 1 })],
      claims: [fakeClaim(5, 1, 1)],
    })
    renderRegistry()
    await screen.findByText('Yours (1)')
    const { user, dialog } = await openClaim('Get another')
    server.state.post = () => {
      server.state.household = null
      return answer(401)
    }

    await user.click(await confirm(dialog))

    await lookupTitle(dialog)
    await waitFor(() =>
      expect(screen.queryByText('Yours (1)')).not.toBeInTheDocument(),
    )
  })

  it('says thank you only once the page is up to date', async () => {
    const server = fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()
    const items = held()
    const answerAll = server.fetchMock.getMockImplementation()!
    server.fetchMock.mockImplementation((url, init) =>
      url.includes('/items') ? items.reply() : answerAll(url, init),
    )

    await user.click(await confirm(dialog))
    await waitFor(() => expect(server.sent()).toHaveLength(1))
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)))

    expect(
      dialog.queryByRole('heading', { name: 'Thank you!' }),
    ).not.toBeInTheDocument()

    items.release(
      Response.json({ items: server.state.items, next_offset: null }),
    )
    await dialog.findByRole('heading', { name: 'Thank you!' })
  })
})

describe('while offline', () => {
  afterEach(() => onlineManager.setOnline(true))

  it('fails at once, and nothing is sent later', async () => {
    const server = fakeRegistry()
    server.state.post = () => Promise.reject(new TypeError('Failed to fetch'))
    renderRegistry()
    const { user, dialog } = await openClaim()
    onlineManager.setOnline(false)

    await user.click(await confirm(dialog))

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

const nameField = (dialog: ReturnType<typeof within>, name = 'First name') =>
  dialog.getByRole('textbox', { name })

async function lookUp(
  user: ReturnType<typeof userEvent.setup>,
  dialog: ReturnType<typeof within>,
) {
  await user.type(nameField(dialog), 'Jane')
  await user.type(nameField(dialog, 'Last name'), 'Doe')
  await user.click(dialog.getByRole('button', { name: 'Find me' }))
}

// The window loses focus and gets it back, which asks again for anything stale.
const refocus = () =>
  act(async () => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await new Promise((resolve) => setTimeout(resolve, 20))
  })

async function openSignedOut(items = [fakeItem(1), fakeItem(2)]) {
  const server = fakeRegistry({ items })
  server.state.household = null
  const queryClient = renderRegistry()
  await screen.findByText('Gift 2')
  const user = userEvent.setup()
  await user.click(screen.getAllByRole('button', { name: "I'll get this" })[1])
  const dialog = within(await screen.findByRole('dialog'))
  const title = await lookupTitle(dialog)
  return { server, queryClient, user, dialog, title }
}

const claimPosts = (server: ReturnType<typeof fakeRegistry>) =>
  server.sent().filter(([, url]) => url === '/api/household/registry/claims')

describe('a guest who is not signed in', () => {
  afterEach(() => focusManager.setFocused(undefined))

  it('gives their name, then confirms the same gift', async () => {
    const { server, user, dialog, title } = await openSignedOut()
    await waitFor(() => expect(title).toHaveFocus())

    await lookUp(user, dialog)

    expect(
      await dialog.findByText('Claiming as The Doe Family'),
    ).toBeInTheDocument()
    const gift = dialog.getByRole('heading', { name: 'Gift 2' })
    await waitFor(() => expect(gift).toHaveFocus())
    await user.click(await confirm(dialog))
    await dialog.findByRole('heading', { name: 'Thank you!' })
    expect(server.sent()).toEqual([
      [
        'POST',
        '/api/household/lookup',
        { first_name: 'Jane', last_name: 'Doe' },
      ],
      [
        'POST',
        '/api/household/registry/claims',
        { item_id: 2, quantity: 1, household_id: 1 },
      ],
    ])
  })

  it('keeps what they typed while /me is asked again', async () => {
    const { server, user, dialog } = await openSignedOut()
    await user.type(nameField(dialog), 'Jane')
    const reads = server.reads('/me')
    const me = held()
    server.state.me = me.reply

    await refocus()

    expect(server.reads('/me')).toBeGreaterThan(reads)
    expect(nameField(dialog)).toHaveValue('Jane')
    server.state.household = null
    await act(async () => me.release(answer(401)))
    expect(nameField(dialog)).toHaveValue('Jane')
  })

  it('keeps the choices while /me is asked again', async () => {
    const { server, user, dialog } = await openSignedOut()
    server.state.lookup = () =>
      Response.json({ choices: [{ id: 3, display_name: 'The Doe Family' }] })
    await lookUp(user, dialog)
    await user.click(
      await dialog.findByRole('radio', { name: 'The Doe Family' }),
    )

    await refocus()

    expect(dialog.getByRole('radio', { name: 'The Doe Family' })).toBeChecked()
  })

  it('keeps what they typed when /me starts failing another way', async () => {
    const { server, user, dialog } = await openSignedOut()
    await user.type(nameField(dialog), 'Jane')
    server.state.me = () => answer(500)

    await refocus()
    await refocus()

    expect(nameField(dialog)).toHaveValue('Jane')
    // And they aren't stuck: the lookup still signs them in.
    await user.type(nameField(dialog, 'Last name'), 'Doe')
    await user.click(dialog.getByRole('button', { name: 'Find me' }))
    expect(await confirm(dialog)).toBeInTheDocument()
  })

  it('offers to try again when /me fails after the lookup', async () => {
    const { server, user, dialog } = await openSignedOut()
    server.state.lookup = () => {
      server.state.me = () => answer(500)
      return new Response(null, { status: 204 })
    }

    await lookUp(user, dialog)

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'Something went wrong. Try again.',
    )
    const me = held()
    server.state.me = me.reply
    await user.click(dialog.getByRole('button', { name: 'Try again' }))
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    // Asking again isn't being signed out, so the names aren't asked for again.
    expect(dialog.queryByRole('textbox')).not.toBeInTheDocument()

    server.state.me = null
    await act(async () =>
      me.release(
        Response.json({
          id: 1,
          display_name: 'The Doe Family',
          has_address: false,
        }),
      ),
    )
    expect(await confirm(dialog)).toBeInTheDocument()
  })

  it('is told when the browser would not keep them signed in', async () => {
    const { server, user, dialog } = await openSignedOut()
    server.state.lookup = () => new Response(null, { status: 204 })

    await lookUp(user, dialog)

    expect(await dialog.findByRole('alert')).toHaveTextContent(BLOCKED)
    noClaimButton(dialog)
    expect(dialog.queryByRole('textbox')).not.toBeInTheDocument()
    await waitFor(() =>
      expect(dialog.getByRole('heading', { name: 'Gift 2' })).toHaveFocus(),
    )
    await refocus()
    expect(dialog.getByRole('alert')).toHaveTextContent(BLOCKED)
  })

  it('forgets that once signed in, so a later sign-out asks the name again', async () => {
    const { server, user, dialog } = await openSignedOut()
    server.state.lookup = () => new Response(null, { status: 204 })
    await lookUp(user, dialog)
    await dialog.findByText(BLOCKED)
    // Signed in from another tab, then out again.
    server.state.household = DOE
    await refocus()
    await confirm(dialog)
    server.state.post = () => {
      server.state.household = null
      return answer(401)
    }

    await user.click(await confirm(dialog))

    expect(await lookupTitle(dialog)).toBeInTheDocument()
    expect(dialog.queryByText(BLOCKED)).not.toBeInTheDocument()
  })

  it('is sent to Mark covered when the browser is an admin’s', async () => {
    const { server, user, dialog } = await openSignedOut()
    server.state.hidden = true

    await lookUp(user, dialog)

    expect(await dialog.findByText(ADMIN)).toBeInTheDocument()
    noClaimButton(dialog)
    expect(claimPosts(server)).toEqual([])
  })

  it('has the page catch up when the answer comes after closing', async () => {
    const { server, user, dialog } = await openSignedOut()
    const lookup = held()
    server.state.lookup = lookup.reply
    await lookUp(user, dialog)
    await user.click(dialog.getByRole('button', { name: 'Close' }))
    await dialogGone()
    const reads = server.reads('/me')

    server.state.household = DOE
    server.state.claims = [fakeClaim(9, 1, 1)]
    await act(async () => lookup.release(new Response(null, { status: 204 })))

    expect(await screen.findByText('Yours (1)')).toBeInTheDocument()
    expect(server.reads('/me')).toBeGreaterThan(reads)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('signing in again after a claim is refused with a 401', () => {
  const signedOutBy401 = (server: ReturnType<typeof fakeRegistry>) => () => {
    server.state.household = null
    return answer(401)
  }

  it('confirms the same gift, without the old error, and claims once', async () => {
    const server = fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()
    server.state.post = signedOutBy401(server)
    await user.click(await confirm(dialog))
    await lookupTitle(dialog)
    server.state.post = null

    await lookUp(user, dialog)

    const button = await confirm(dialog)
    expect(dialog.queryByRole('alert')).not.toBeInTheDocument()
    expect(dialog.queryByRole('textbox')).not.toBeInTheDocument()
    await user.click(button)
    await dialog.findByRole('heading', { name: 'Thank you!' })
    expect(claimPosts(server)).toHaveLength(2)
  })

  it('does the same for a claim the dialog was only following', async () => {
    const { server, post, user, dialog } = await reopenWhileSaving(1)
    server.state.household = null
    await act(async () => post.release(answer(401)))
    await lookupTitle(dialog)
    server.state.post = null

    await lookUp(user, dialog)

    const button = await confirm(dialog)
    expect(dialog.queryByRole('alert')).not.toBeInTheDocument()
    await user.click(button)
    await dialog.findByRole('heading', { name: 'Thank you!' })
    expect(claimPosts(server)).toHaveLength(2)
  })

  it('keeps the number left that a refusal gave, through signing in again', async () => {
    const server = fakeRegistry({ items: [fakeItem(1, { desired: 5 })] })
    const queryClient = renderRegistry()
    const { user, dialog } = await openClaim()
    server.state.post = () => answer(409, 'Only 2 left')
    await user.click(await confirm(dialog))
    await dialog.findByRole('alert')
    server.state.household = null
    await act(() =>
      queryClient.refetchQueries({ queryKey: ['household', 'me'] }),
    )
    await lookupTitle(dialog)

    await lookUp(user, dialog)

    expect(await dialog.findByText('2 still needed')).toBeInTheDocument()
    expect(dialog.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows the lookup again if that happens twice', async () => {
    const server = fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()
    server.state.post = signedOutBy401(server)
    await user.click(await confirm(dialog))
    await lookupTitle(dialog)
    await lookUp(user, dialog)

    await user.click(await confirm(dialog))

    expect(await lookupTitle(dialog)).toBeInTheDocument()
    expect(dialog.queryByText(BLOCKED)).not.toBeInTheDocument()
  })
})

const notMe = (dialog: ReturnType<typeof within>) =>
  dialog.findByRole('button', { name: 'Not you?' })

const SIGN_OUT = ['POST', '/api/household/signout', undefined]

// Off, but still focusable, so a keyboard user keeps their place.
function expectOff(button: HTMLElement) {
  expect(button).toHaveAttribute('aria-disabled', 'true')
  expect(button).not.toHaveAttribute('disabled')
}

const signOuts = (server: ReturnType<typeof fakeRegistry>) =>
  server.sent().filter(([, url]) => url === '/api/household/signout')

describe('"Not you?" on the confirm step', () => {
  it('signs the browser out and asks who this is, then claims as them', async () => {
    const server = fakeRegistry({
      items: [fakeItem(1, { desired: 3, claimed: 1 })],
      claims: [fakeClaim(5, 1, 1)],
    })
    renderRegistry()
    await screen.findByText('Yours (1)')
    const { user, dialog } = await openClaim('Get another')

    await user.click(await notMe(dialog))

    const title = await lookupTitle(dialog)
    await waitFor(() => expect(title).toHaveFocus())
    expect(server.sent()).toEqual([SIGN_OUT])
    expect(screen.queryByText('Yours (1)')).not.toBeInTheDocument()

    await lookUp(user, dialog)
    await user.click(await confirm(dialog))

    await dialog.findByRole('heading', { name: 'Thank you!' })
    expect(claimPosts(server)).toEqual([
      [
        'POST',
        '/api/household/registry/claims',
        { item_id: 1, quantity: 1, household_id: 1 },
      ],
    ])
    expect(screen.getByText('Yours (2)')).toBeInTheDocument()
  })

  it('shows the next household its own claims, not the last one’s', async () => {
    const server = fakeRegistry({
      items: [fakeItem(1, { desired: 3, claimed: 1 })],
      claims: [fakeClaim(5, 1, 1)],
    })
    server.state.lookupAs = 'Jane Doe and Guest'
    renderRegistry()
    await screen.findByText('Yours (1)')
    const { user, dialog } = await openClaim('Get another')
    await user.click(await notMe(dialog))
    await lookupTitle(dialog)

    await lookUp(user, dialog)

    expect(
      await dialog.findByText('Claiming as Jane Doe and Guest'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/^Yours/)).not.toBeInTheDocument()
    await user.click(await confirm(dialog))
    expect(await screen.findByText('Yours (1)')).toBeInTheDocument()
  })

  it('drops the failed sign-out message once the guest claims instead', async () => {
    const server = fakeRegistry()
    server.state.signout = () => answer(500)
    const post = held()
    server.state.post = post.reply
    renderRegistry()
    const { user, dialog } = await openClaim()
    await user.click(await notMe(dialog))
    await dialog.findByRole('alert')

    await user.click(await confirm(dialog))

    await waitFor(() =>
      expect(dialog.queryByRole('alert')).not.toBeInTheDocument(),
    )
    expect(dialog.getByRole('button', { name: 'Saving…' })).toBeInTheDocument()
  })

  it('stays on confirm, and says so, when signing out fails', async () => {
    const server = fakeRegistry()
    server.state.signout = () => answer(500)
    renderRegistry()
    const { user, dialog } = await openClaim()

    await user.click(await notMe(dialog))

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      "Couldn't sign you out. Try again.",
    )
    expect(dialog.getByText('Claiming as The Doe Family')).toBeInTheDocument()
    expect(dialog.queryByRole('textbox')).not.toBeInTheDocument()

    server.state.signout = null
    await user.click(await notMe(dialog))

    expect(await lookupTitle(dialog)).toBeInTheDocument()
  })

  it('sends one sign-out, and no claim while it is out', async () => {
    const server = fakeRegistry()
    const signout = held()
    server.state.signout = signout.reply
    renderRegistry()
    const { dialog } = await openClaim()
    const leave = await notMe(dialog)
    const claim = await confirm(dialog)

    act(() => {
      fireEvent.click(leave)
      fireEvent.click(leave)
      fireEvent.click(claim)
    })

    await waitFor(() => expect(claim).toHaveAttribute('aria-disabled', 'true'))
    // Let anything else that was going to be sent go.
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    expect(server.sent()).toEqual([SIGN_OUT])
    expectOff(leave)
    await act(async () => signout.release(answer(500)))
    await waitFor(() =>
      expect(claim).not.toHaveAttribute('aria-disabled', 'true'),
    )
  })

  it.each([
    ['the same gift', 0],
    ['another gift', 1],
  ])(
    'still holds back claims in a dialog reopened on %s',
    async (_name, index) => {
      const server = fakeRegistry({ items: [fakeItem(1), fakeItem(2)] })
      const signout = held()
      server.state.signout = signout.reply
      renderRegistry()
      await screen.findByText('Gift 2')
      const user = userEvent.setup()
      const open = async (at: number) => {
        await user.click(
          screen.getAllByRole('button', { name: "I'll get this" })[at],
        )
        return within(await screen.findByRole('dialog'))
      }
      const first = await open(0)
      await user.click(await notMe(first))
      await user.click(first.getByRole('button', { name: 'Close' }))
      await dialogGone()

      const second = await open(index)
      const claim = await confirm(second)
      expectOff(claim)
      expectOff(await notMe(second))
      await user.click(claim)
      await user.click(await notMe(second))

      expect(server.sent()).toEqual([SIGN_OUT])
      server.state.household = null
      await act(async () =>
        signout.release(new Response(null, { status: 204 })),
      )
      expect(await lookupTitle(second)).toBeInTheDocument()
    },
  )

  it('is not possible while a claim is on the way', async () => {
    const server = fakeRegistry()
    const post = held()
    server.state.post = post.reply
    renderRegistry()
    const { dialog } = await openClaim()
    const leave = await notMe(dialog)
    const claim = await confirm(dialog)

    act(() => {
      fireEvent.click(claim)
      fireEvent.click(leave)
    })

    await waitFor(() => expectOff(leave))
    fireEvent.click(leave)
    expect(signOuts(server)).toEqual([])
  })

  it('is not possible while a claim on another gift is on the way', async () => {
    const server = fakeRegistry({ items: [fakeItem(1), fakeItem(2)] })
    const post = held()
    server.state.post = post.reply
    renderRegistry()
    await screen.findByText('Gift 2')
    const user = userEvent.setup()
    const open = async (index: number) => {
      await user.click(
        screen.getAllByRole('button', { name: "I'll get this" })[index],
      )
      return within(await screen.findByRole('dialog'))
    }
    const first = await open(0)
    await user.click(await confirm(first))
    await user.click(first.getByRole('button', { name: 'Close' }))
    await dialogGone()

    const second = await open(1)

    const leave = await notMe(second)
    expectOff(leave)
    await user.click(leave)
    expect(signOuts(server)).toEqual([])
  })

  it('drops what the last claim was refused for', async () => {
    const server = fakeRegistry()
    server.state.post = () => answer(500)
    renderRegistry()
    const { user, dialog } = await openClaim()
    await user.click(await confirm(dialog))
    await dialog.findByRole('alert')

    await user.click(await notMe(dialog))
    await lookupTitle(dialog)
    await lookUp(user, dialog)

    await confirm(dialog)
    expect(dialog.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('a /me that failed some other way before the dialog opened', () => {
  it('shows loading, then the error step, never the name lookup', async () => {
    const server = fakeRegistry()
    server.state.me = () => answer(500)
    renderRegistry()
    await screen.findByRole('button', { name: "I'll get this" })
    await waitFor(() => expect(server.reads('/me')).toBe(1))
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    const me = held()
    server.state.me = me.reply

    const { user, dialog } = await openClaim()

    expect(await dialog.findByText('Loading…')).toBeInTheDocument()
    expect(dialog.queryByRole('textbox')).not.toBeInTheDocument()
    await act(async () => me.release(answer(500)))
    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'Something went wrong. Try again.',
    )
    expect(dialog.queryByRole('textbox')).not.toBeInTheDocument()

    server.state.me = null
    await user.click(dialog.getByRole('button', { name: 'Try again' }))
    expect(await confirm(dialog)).toBeInTheDocument()
  })

  it('still shows the lookup at once to a guest known to be signed out', async () => {
    const server = fakeRegistry()
    server.state.household = null
    renderRegistry()
    await screen.findByRole('button', { name: "I'll get this" })
    await waitFor(() => expect(server.reads('/me')).toBe(1))
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    server.state.me = () => new Promise<Response>(() => {})

    const { dialog } = await openClaim()

    expect(dialog.getByRole('textbox', { name: 'First name' })).toBeVisible()
    expect(dialog.queryByText('Loading…')).not.toBeInTheDocument()
  })
})
