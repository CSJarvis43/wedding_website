import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { Button } from './button'

describe('Button while pending', () => {
  it('says it is saving, with a spinner that stays still under reduced motion', () => {
    render(<Button pending>Send address</Button>)

    const button = screen.getByRole('button', { name: 'Saving…' })
    const spinner = button.querySelector('svg')
    expect(spinner).toHaveAttribute('aria-hidden', 'true')
    expect(spinner).toHaveClass('motion-safe:animate-spin')
  })

  it('takes another label for work that is not a save', () => {
    render(
      <Button pending pendingLabel="Logging in…">
        Log in
      </Button>,
    )

    expect(
      screen.getByRole('button', { name: 'Logging in…' }),
    ).toBeInTheDocument()
  })

  it('keeps focus and ignores clicks', async () => {
    const onClick = vi.fn()
    render(
      <Button pending onClick={onClick}>
        Save
      </Button>,
    )
    const button = screen.getByRole('button')
    const user = userEvent.setup()

    await user.tab()
    await user.click(button)
    await user.keyboard('{Enter}')

    expect(button).toHaveFocus()
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).not.toHaveAttribute('disabled')
    expect(onClick).not.toHaveBeenCalled()
  })

  it('is as before when nothing is pending', () => {
    render(<Button pending={false}>Save</Button>)

    const button = screen.getByRole('button', { name: 'Save' })
    expect(button.querySelector('svg')).toBeNull()
    expect(button).not.toHaveAttribute('aria-disabled')
  })
})
