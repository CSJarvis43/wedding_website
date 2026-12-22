import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { Dialog, DialogContent, DialogTitle, DialogTrigger } from './dialog'

async function openDialog() {
  const user = userEvent.setup()
  render(
    <Dialog>
      <DialogTrigger>Open it</DialogTrigger>
      <DialogContent>
        <DialogTitle>A title</DialogTitle>
        <p>Some words</p>
      </DialogContent>
    </Dialog>,
  )
  await user.click(screen.getByRole('button', { name: 'Open it' }))
  return user
}

const gone = () =>
  waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

describe('Dialog', () => {
  it('opens named by its title, with focus inside', async () => {
    await openDialog()

    const dialog = await screen.findByRole('dialog', { name: 'A title' })
    await waitFor(() => expect(dialog).toContainElement(focused()))
  })

  it('closes on Escape and puts focus back on the trigger', async () => {
    const user = await openDialog()
    await screen.findByRole('dialog')

    await user.keyboard('{Escape}')

    await gone()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Open it' })).toHaveFocus(),
    )
  })

  // jsdom can't scroll, so this pins the structure that keeps the button in view.
  it('keeps the Close button outside the part that scrolls', async () => {
    await openDialog()
    const close = await screen.findByRole('button', { name: 'Close' })
    // No role tells the scrolling part apart, hence the slot.
    const body = document.querySelector('[data-slot="dialog-body"]')

    expect(body).toContainElement(screen.getByText('Some words'))
    expect(body).not.toContainElement(close)
  })

  it('closes from the Close button', async () => {
    const user = await openDialog()

    await user.click(await screen.findByRole('button', { name: 'Close' }))

    await gone()
  })
})

const focused = () => document.activeElement as HTMLElement
