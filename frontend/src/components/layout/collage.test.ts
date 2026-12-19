import { describe, expect, it } from 'vitest'

import { buildCollage, type CollageGroup, type CollagePhoto } from './collage'

function photos(n: number): CollagePhoto[] {
  return Array.from({ length: n }, (_, i) => ({ src: `/photos/${i + 1}.webp` }))
}

function tilesOf(groups: CollageGroup[]) {
  return groups.flatMap((g) =>
    g.kind === 'wide' ? [g.tile] : [...g.left, ...g.right],
  )
}

describe('buildCollage', () => {
  it('fills the collage with placeholder tiles when there are no photos', () => {
    const tiles = tilesOf(buildCollage([]))

    expect(tiles.length).toBeGreaterThan(0)
    expect(tiles.every((t) => t.photo === undefined)).toBe(true)
  })

  it('uses every photo exactly once', () => {
    for (const n of [1, 3, 5, 7, 15, 22]) {
      const list = photos(n)
      const used = tilesOf(buildCollage(list)).map((t) => t.photo?.src)

      expect(used.sort()).toEqual(list.map((p) => p.src).sort())
    }
  })

  it('gives both columns of a pair the same total height', () => {
    for (const groups of [buildCollage([]), buildCollage(photos(22), 2)]) {
      for (const g of groups) {
        if (g.kind !== 'pair') continue
        const sum = (col: { height: number }[]) =>
          col.reduce((total, t) => total + t.height, 0)
        expect(sum(g.left)).toBe(sum(g.right))
      }
    }
  })

  it('starts from a different photo and group for a different offset', () => {
    const list = photos(15)

    const a = buildCollage(list, 0)
    const b = buildCollage(list, 2)

    expect(tilesOf(b)[0].photo?.src).not.toBe(tilesOf(a)[0].photo?.src)
    expect(
      b[0].kind === a[0].kind && tilesOf(b)[0].height === tilesOf(a)[0].height,
    ).toBe(false)
  })

  it('gives every tile a unique key', () => {
    const keys = tilesOf(buildCollage(photos(22))).map((t) => t.key)

    expect(new Set(keys).size).toBe(keys.length)
  })
})
