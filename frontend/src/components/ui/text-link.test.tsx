import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { describe, expect, it } from 'vitest'

import { TextButton, TextLink } from './text-link'

describe('TextLink', () => {
  it('renders an in-app link for `to`', async () => {
    const router = createMemoryRouter([
      { path: '/', element: <TextLink to="/next">Next</TextLink> },
      { path: '/next', element: <p>Arrived</p> },
    ])
    render(<RouterProvider router={router} />)
    const link = screen.getByRole('link', { name: 'Next' })
    expect(link).toHaveAttribute('href', '/next')

    await userEvent.setup().click(link)

    expect(await screen.findByText('Arrived')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/next')
  })

  it('renders a plain anchor for `href`, passing target and rel', () => {
    render(
      <TextLink
        href="https://store.example.com/gift"
        target="_blank"
        rel="noopener noreferrer"
      >
        Store
      </TextLink>,
    )

    const link = screen.getByRole('link', { name: 'Store' })
    expect(link).toHaveAttribute('href', 'https://store.example.com/gift')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })
})

describe('TextButton', () => {
  it('is a button that does not submit forms', () => {
    render(<TextButton>Undo</TextButton>)

    expect(screen.getByRole('button', { name: 'Undo' })).toHaveAttribute(
      'type',
      'button',
    )
  })
})
