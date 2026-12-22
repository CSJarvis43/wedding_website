import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { Checkbox } from './checkbox'

function Controlled({ onCheckedChange }: { onCheckedChange: () => void }) {
  const [checked, setChecked] = useState(false)
  return (
    <Checkbox
      checked={checked}
      onCheckedChange={(value) => {
        setChecked(value)
        onCheckedChange()
      }}
    >
      Use the new address
    </Checkbox>
  )
}

describe('Checkbox', () => {
  it('is a real checkbox named by its label text', () => {
    render(<Checkbox>Use the new address</Checkbox>)

    const box = screen.getByRole('checkbox', { name: 'Use the new address' })
    expect(box.tagName).toBe('INPUT')
    expect(box).not.toBeChecked()
  })

  it('toggles by clicking the box or the label, and reports the new state', async () => {
    const user = userEvent.setup()
    const onCheckedChange = vi.fn()
    render(<Controlled onCheckedChange={onCheckedChange} />)
    const box = screen.getByRole('checkbox')

    await user.click(box)
    expect(box).toBeChecked()
    await user.click(screen.getByText('Use the new address'))
    expect(box).not.toBeChecked()

    expect(onCheckedChange).toHaveBeenCalledTimes(2)
  })

  it('passes the new checked value to onCheckedChange', async () => {
    const user = userEvent.setup()
    const onCheckedChange = vi.fn()
    render(<Checkbox onCheckedChange={onCheckedChange}>Import</Checkbox>)

    await user.click(screen.getByRole('checkbox'))

    expect(onCheckedChange).toHaveBeenCalledWith(true)
  })

  it('toggles with the Space key', async () => {
    const user = userEvent.setup()
    render(<Checkbox>Import</Checkbox>)

    await user.tab()
    expect(screen.getByRole('checkbox')).toHaveFocus()
    await user.keyboard(' ')

    expect(screen.getByRole('checkbox')).toBeChecked()
  })

  it('can be disabled, and then ignores clicks', async () => {
    const user = userEvent.setup()
    const onCheckedChange = vi.fn()
    render(
      <Checkbox disabled onCheckedChange={onCheckedChange}>
        Import
      </Checkbox>,
    )

    await user.click(screen.getByRole('checkbox'))

    expect(screen.getByRole('checkbox')).toBeDisabled()
    expect(onCheckedChange).not.toHaveBeenCalled()
  })

  it('keeps extra attributes such as aria-describedby on the input', () => {
    render(<Checkbox aria-describedby="why">Import</Checkbox>)

    expect(screen.getByRole('checkbox')).toHaveAttribute(
      'aria-describedby',
      'why',
    )
  })

  it('gives the label a hit area at least 44px tall', () => {
    render(<Checkbox>Import</Checkbox>)

    const label = screen.getByRole('checkbox').closest('label')
    expect(label).toHaveClass('min-h-11')
  })

  it('stays focusable but keeps its tick when aria-disabled', async () => {
    const user = userEvent.setup()
    const onCheckedChange = vi.fn()
    const onChange = vi.fn()
    render(
      <Checkbox
        aria-disabled="true"
        onCheckedChange={onCheckedChange}
        onChange={onChange}
      >
        Import
      </Checkbox>,
    )
    const box = screen.getByRole('checkbox')

    await user.tab()
    expect(box).toHaveFocus()
    expect(box).not.toBeDisabled()
    await user.keyboard(' ')
    await user.click(box)
    await user.click(screen.getByText('Import'))

    expect(box).not.toBeChecked()
    expect(onCheckedChange).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  })
})
