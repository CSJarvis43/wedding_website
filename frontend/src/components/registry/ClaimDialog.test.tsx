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
  it('offers no claim button to a signed-out guest', async () => {
    const server = fakeRegistry()
    server.state.me = () => answer(401)
    renderRegistry()

    await screen.findByText('Gift 1')
    await screen.findByText(/open the personal link/)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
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
      ['POST', '/api/household/registry/claims', { item_id: 1, quantity: 2 }],
    ])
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
const ENDED =
  'Your sign-in ended, so nothing was claimed. Open your personal link to continue.'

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

  it('says the sign-in ended on a 401, also while asking who is there again', async () => {
    const server = fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()
    server.state.post = () => {
      // /me never answers, so it stays in the middle of asking.
      server.state.me = () => new Promise<Response>(() => {})
      return answer(401)
    }

    await user.click(await confirm(dialog))

    expect(await dialog.findByText(ENDED)).toBeInTheDocument()
    noClaimButton(dialog)
  })

  it('says the sign-in ended when it was gone by the time the dialog asked', async () => {
    const server = fakeRegistry()
    renderRegistry()
    await screen.findByRole('button', { name: "I'll get this" })
    server.state.me = () => answer(401)

    const { dialog } = await openClaim()

    expect(await dialog.findByText(ENDED)).toBeInTheDocument()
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
    [401, 'nope', ENDED],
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
    await dialog.findByRole('alert')

    server.state.post = () => answer(409, 'Only 0 left')
    await user.click(await confirm(dialog))

    expect(await dialog.findByText(covered(1))).toBeInTheDocument()
    expect(dialog.queryByText(/Someone else/)).not.toBeInTheDocument()
  })
})

describe('what a claim does to the page', () => {
  it('asks who is signed in again after a 401, and drops the claim buttons', async () => {
    const server = fakeRegistry()
    renderRegistry()
    const { user, dialog } = await openClaim()
    server.state.post = () => {
      server.state.me = () => answer(401)
      return answer(401)
    }

    await user.click(await confirm(dialog))

    expect(
      await screen.findByText(
        'To claim a gift, open the personal link we sent you.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText("I'll get this")).not.toBeInTheDocument()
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
