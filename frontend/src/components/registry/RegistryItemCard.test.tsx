import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { RegistryItem } from '@/lib/registry'

import { RegistryItemCard } from './RegistryItemCard'

const item: RegistryItem = {
  id: 1,
  name: 'Dutch oven',
  note: 'Any color is fine',
  price_cents: 35000,
  store_url: 'https://store.example.com/dutch-oven',
  image_url: 'https://store.example.com/dutch-oven.jpg',
  desired: 1,
  claimed: 0,
}

function renderCard(overrides: Partial<RegistryItem> = {}) {
  return render(<RegistryItemCard item={{ ...item, ...overrides }} />)
}

describe('RegistryItemCard', () => {
  it('shows the name, note and price', () => {
    renderCard()
    expect(screen.getByText('Dutch oven')).toBeInTheDocument()
    expect(screen.getByText('Any color is fine')).toBeInTheDocument()
    expect(screen.getByText('$350.00')).toBeInTheDocument()
  })

  it('leaves out a missing price and note', () => {
    renderCard({ price_cents: null, note: null })
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument()
    expect(screen.queryByText('Any color is fine')).not.toBeInTheDocument()
  })

  it('shows neither a count nor "Purchased" for one unwanted-yet item', () => {
    renderCard({ desired: 1, claimed: 0 })
    expect(screen.queryByText(/still needed/)).not.toBeInTheDocument()
    expect(screen.queryByText('Purchased')).not.toBeInTheDocument()
  })

  it.each([
    [3, '5 of 8 still needed'],
    [0, '8 of 8 still needed'],
  ])('with %i of 8 claimed, says %s', (claimed, words) => {
    renderCard({ desired: 8, claimed })
    expect(screen.getByText(words)).toBeInTheDocument()
    expect(screen.queryByText('Purchased')).not.toBeInTheDocument()
  })

  it('says Purchased once a single item is claimed', () => {
    renderCard({ desired: 1, claimed: 1 })
    expect(screen.getByText('Purchased')).toBeInTheDocument()
    expect(screen.queryByText(/still needed/)).not.toBeInTheDocument()
  })

  it('says Purchased once every one of several is claimed', () => {
    renderCard({ desired: 8, claimed: 8 })
    expect(screen.getByText('Purchased')).toBeInTheDocument()
    expect(screen.queryByText(/still needed/)).not.toBeInTheDocument()
  })

  it('says Purchased on an item with no picture, outside the placeholder', () => {
    renderCard({ desired: 1, claimed: 1, image_url: null })
    const placeholder = screen.getByRole('img', { name: 'No picture' })
    // Inside role="img" the words would be hidden from screen readers.
    expect(placeholder).not.toContainElement(screen.getByText('Purchased'))
  })

  it.each([
    ['a picture', {}],
    ['no picture', { image_url: null }],
  ])(
    'names the gift before saying it is Purchased, with %s',
    (_name, overrides) => {
      renderCard({ desired: 1, claimed: 1, ...overrides })
      // Otherwise a screen reader attaches "Purchased" to the gift before this one.
      const heading = screen.getByRole('heading', { name: 'Dutch oven' })
      expect(
        heading.compareDocumentPosition(screen.getByText('Purchased')),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    },
  )

  it('links to the store in a new tab without leaking the opener', () => {
    renderCard()
    const link = screen.getByRole('link', { name: /view at store/i })
    expect(link).toHaveAttribute('href', 'https://store.example.com/dutch-oven')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
  })

  it('renders no link for a store URL that is not http(s)', () => {
    renderCard({ store_url: 'javascript:alert(1)' })
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('renders no link for a scheme that only starts with "http"', () => {
    renderCard({ store_url: 'httpfoo:alert(1)' })
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('loads the picture lazily', () => {
    const { container } = renderCard()
    const img = container.querySelector('img')
    expect(img).toHaveAttribute('src', item.image_url)
    expect(img).toHaveAttribute('loading', 'lazy')
  })

  it('swaps a picture that fails to load for the placeholder', () => {
    const { container } = renderCard()
    fireEvent.error(container.querySelector('img')!)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByRole('img', { name: 'No picture' })).toBeInTheDocument()
  })

  it('shows the placeholder when there is no picture', () => {
    const { container } = renderCard({ image_url: null })
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByRole('img', { name: 'No picture' })).toBeInTheDocument()
  })

  it('has no button when nobody can claim', () => {
    renderCard()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it.each([
    [0, "I'll get this"],
    [2, 'Get another'],
  ])('with %i yours, offers "%s"', (mine, name) => {
    const onClaim = vi.fn()
    render(
      <RegistryItemCard
        item={{ ...item, desired: 4, claimed: mine }}
        mine={mine}
        onClaim={onClaim}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name }))
    expect(onClaim).toHaveBeenCalledOnce()
  })

  it('offers no claim once none are left', () => {
    render(
      <RegistryItemCard item={{ ...item, claimed: 1 }} onClaim={() => {}} />,
    )
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('offers Undo only on your own claim', () => {
    const onUndo = vi.fn()
    const { rerender } = render(
      <RegistryItemCard item={item} mine={0} onUndo={onUndo} />,
    )
    expect(
      screen.queryByRole('button', { name: 'Undo' }),
    ).not.toBeInTheDocument()

    rerender(<RegistryItemCard item={item} mine={1} onUndo={onUndo} />)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(onUndo).toHaveBeenCalledOnce()
  })
})
