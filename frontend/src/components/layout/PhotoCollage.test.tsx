import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { PhotoCollage } from './PhotoCollage'

const photos = [
  { src: '/photos/1.webp' },
  { src: '/photos/2.webp' },
  { src: '/photos/3.webp' },
]

function pane(container: HTMLElement) {
  return container.querySelector('[data-slot="photo-collage"]')!
}

describe('PhotoCollage', () => {
  it('is decorative, hidden from assistive technology', () => {
    const { container } = render(
      <PhotoCollage photos={photos} direction="up" />,
    )

    expect(pane(container)).toHaveAttribute('aria-hidden', 'true')
  })

  it('draws the set twice, so the loop has no seam', () => {
    const { container } = render(
      <PhotoCollage photos={photos} direction="up" />,
    )

    const track = container.querySelector('[data-slot="collage-track"]')!
    const copies = [...track.children].map((copy) =>
      [...copy.querySelectorAll('img')].map((img) => img.getAttribute('src')),
    )
    expect(copies).toHaveLength(2)
    expect(copies[1]).toEqual(copies[0])
    for (const { src } of photos) {
      expect(copies[0]).toContain(src)
    }
  })

  it('gives photos empty alt text and lazy loading', () => {
    const { container } = render(
      <PhotoCollage photos={photos} direction="up" />,
    )

    const images = [...container.querySelectorAll('img')]
    expect(images.length).toBeGreaterThan(0)
    for (const img of images) {
      expect(img).toHaveAttribute('alt', '')
      expect(img).toHaveAttribute('loading', 'lazy')
    }
  })

  it('marks its direction and whether it is paused', () => {
    const { container, rerender } = render(
      <PhotoCollage photos={photos} direction="down" />,
    )
    expect(pane(container)).toHaveAttribute('data-direction', 'down')
    expect(pane(container)).not.toHaveAttribute('data-paused')

    rerender(<PhotoCollage photos={photos} direction="down" paused />)
    expect(pane(container)).toHaveAttribute('data-paused')
  })

  it('stops its drift from the paused marker, not a separate flag', () => {
    const { container } = render(
      <PhotoCollage photos={photos} direction="up" paused />,
    )

    // jsdom can't run CSS, so check the wiring: the track's animation is
    // paused by a class keyed on the pane's data-paused attribute, which the
    // other tests (and GuestLayout's) assert.
    const track = container.querySelector('[data-slot="collage-track"]')!
    expect(track.className).toContain(
      'in-data-paused:[animation-play-state:paused]',
    )
    expect(pane(container)).toContainElement(track as HTMLElement)
  })

  it('shows placeholder tiles when there are no photos', () => {
    const { container } = render(<PhotoCollage photos={[]} direction="up" />)

    expect(container.querySelectorAll('img')).toHaveLength(0)
    expect(
      container.querySelectorAll('[data-slot="collage-placeholder"]').length,
    ).toBeGreaterThan(0)
  })

  it('leaves a plain tile of the same size when a photo fails to load', () => {
    const { container } = render(
      <PhotoCollage photos={photos} direction="up" />,
    )
    const before = container.querySelectorAll('img').length
    const img = container.querySelector('img')!
    const height = img.style.height

    fireEvent.error(img)

    expect(container.querySelectorAll('img')).toHaveLength(before - 1)
    const tile = container.querySelector<HTMLElement>(
      '[data-slot="collage-failed"]',
    )!
    expect(tile.style.height).toBe(height)
    expect(tile).toBeEmptyDOMElement()
  })
})
