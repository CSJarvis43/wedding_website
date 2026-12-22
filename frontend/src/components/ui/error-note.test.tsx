import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { ErrorNote } from './error-note'

describe('ErrorNote', () => {
  it('renders its children with a hidden icon', () => {
    const { container } = render(<ErrorNote>Something broke.</ErrorNote>)

    expect(screen.getByText('Something broke.')).toBeInTheDocument()
    expect(container.querySelector('svg')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
  })

  it('passes role and id through', () => {
    render(
      <ErrorNote role="alert" id="name-error">
        Something broke.
      </ErrorNote>,
    )

    const note = screen.getByRole('alert')
    expect(note).toHaveAttribute('id', 'name-error')
    expect(note).toHaveTextContent('Something broke.')
  })

  it('has no role of its own', () => {
    const { container } = render(<ErrorNote>Something broke.</ErrorNote>)

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(container.firstElementChild).not.toHaveAttribute('role')
  })
})
