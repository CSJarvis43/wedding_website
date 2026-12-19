export type CollagePhoto = { src: string }

export type CollageTile = { key: string; height: number; photo?: CollagePhoto }

export type CollageGroup =
  | { kind: 'wide'; tile: CollageTile }
  | { kind: 'pair'; left: CollageTile[]; right: CollageTile[] }

type Pattern =
  { wide: number } | { left: [number, number]; right: [number, number] }

// Tile heights in px, from the PageLayout mockup in the design system. Each
// group is one full-width tile, or two columns whose tiles add up to the same
// height, so the collage never leaves a hole.
const PATTERNS: Pattern[] = [
  { wide: 240 },
  { left: [160, 220], right: [240, 140] },
  { wide: 180 },
  { left: [260, 120], right: [150, 230] },
  { wide: 200 },
  { left: [200, 180], right: [120, 260] },
]

// One full cycle of the patterns.
const PLACEHOLDER_COUNT = PATTERNS.reduce(
  (n, p) => n + ('wide' in p ? 1 : 4),
  0,
)

// Arrange photos into collage groups. With no photos, the collage is one cycle
// of placeholder tiles. `offset` rotates both the starting pattern and the
// starting photo, so two panes built from one list don't mirror each other.
export function buildCollage(
  photos: CollagePhoto[],
  offset = 0,
): CollageGroup[] {
  const count = photos.length || PLACEHOLDER_COUNT
  const start = photos.length ? offset % photos.length : 0
  let used = 0

  const tile = (height: number): CollageTile => {
    const index = (start + used) % count
    used += 1
    return photos.length
      ? { key: `photo-${index}`, height, photo: photos[index] }
      : { key: `placeholder-${index}`, height }
  }

  const groups: CollageGroup[] = []
  for (let i = 0; used < count; i++) {
    const pattern = PATTERNS[(i + offset) % PATTERNS.length]
    if ('wide' in pattern || count - used < 4) {
      // Too few photos left to fill a pair: finish with full-width tiles.
      const height = 'wide' in pattern ? pattern.wide : pattern.left[0]
      groups.push({ kind: 'wide', tile: tile(height) })
    } else {
      groups.push({
        kind: 'pair',
        left: pattern.left.map(tile),
        right: pattern.right.map(tile),
      })
    }
  }
  return groups
}
