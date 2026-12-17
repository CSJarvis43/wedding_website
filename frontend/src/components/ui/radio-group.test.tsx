import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { RadioGroup, RadioGroupItem } from './radio-group'

function renderGroup(onValueChange = vi.fn()) {
  render(
    <RadioGroup legend="Jane Doe" onValueChange={onValueChange}>
      <RadioGroupItem value="attending">Attending</RadioGroupItem>
      <RadioGroupItem value="declined">Can&apos;t make it</RadioGroupItem>
    </RadioGroup>,
  )
  return onValueChange
}

describe("RadioGroup (segmented Attending / Can't make it)", () => {
  it('is a fieldset named by its legend, holding real radios', () => {
    renderGroup()

    const fieldset = screen.getByRole('group', { name: 'Jane Doe' })
    expect(fieldset.tagName).toBe('FIELDSET')
    expect(fieldset.querySelector('legend')).toHaveTextContent('Jane Doe')
    expect(screen.getByRole('radiogroup', { name: 'Jane Doe' })).toBeVisible()
    expect(screen.getAllByRole('radio')).toHaveLength(2)
    expect(
      screen.getByRole('radio', { name: "Can't make it" }),
    ).toBeInTheDocument()
    // Base UI keeps a native radio input in each item for form submission.
    expect(fieldset.querySelectorAll('input[type="radio"]')).toHaveLength(2)
  })

  it('selects an option on click and reports it', async () => {
    const user = userEvent.setup()
    const onValueChange = renderGroup()

    await user.click(screen.getByRole('radio', { name: 'Attending' }))

    expect(onValueChange).toHaveBeenCalledWith('attending', expect.anything())
    expect(screen.getByRole('radio', { name: 'Attending' })).toBeChecked()
    expect(
      screen.getByRole('radio', { name: "Can't make it" }),
    ).not.toBeChecked()
  })

  it('moves the selection with the arrow keys', async () => {
    const user = userEvent.setup()
    renderGroup()

    await user.click(screen.getByRole('radio', { name: 'Attending' }))
    await user.keyboard('{ArrowRight}')

    expect(screen.getByRole('radio', { name: "Can't make it" })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Attending' })).not.toBeChecked()
  })

  it('marks the selected segment so it can be styled', async () => {
    const user = userEvent.setup()
    renderGroup()

    await user.click(screen.getByRole('radio', { name: 'Attending' }))

    expect(screen.getByRole('radio', { name: 'Attending' })).toHaveAttribute(
      'data-checked',
    )
    expect(
      screen.getByRole('radio', { name: "Can't make it" }),
    ).not.toHaveAttribute('data-checked')
  })
})
