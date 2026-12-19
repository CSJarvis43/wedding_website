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

// The shortest one copy of the set may be, in px of tiles (gaps add more). A
// pane is as tall as the screen, and once a copy is shorter than the pane the
// loop shows a blank band; this covers a 4K monitor at 100% (2160px) with room
// to spare.
const MIN_COPY_HEIGHT = 3000

// Arrange photos into collage groups, adding groups until every photo is used
// and the copy is at least MIN_COPY_HEIGHT tall. With no photos the tiles are
// placeholders; a short list repeats. `offset` rotates both the starting
// pattern and the starting photo, so two panes built from one list don't
// mirror each other.
export function buildCollage(
  photos: CollagePhoto[],
  offset = 0,
): CollageGroup[] {
  const start = photos.length ? offset % photos.length : 0
  let used = 0
  let height = 0

  const tile = (tileHeight: number): CollageTile => {
    const key = used
    used += 1
    return photos.length
      ? {
          key: `photo-${key}`,
          height: tileHeight,
          photo: photos[(start + key) % photos.length],
        }
      : { key: `placeholder-${key}`, height: tileHeight }
  }

  const groups: CollageGroup[] = []
  for (let i = 0; used < photos.length || height < MIN_COPY_HEIGHT; i++) {
    const pattern = PATTERNS[(i + offset) % PATTERNS.length]
    if ('wide' in pattern) {
      groups.push({ kind: 'wide', tile: tile(pattern.wide) })
      height += pattern.wide
    } else {
      groups.push({
        kind: 'pair',
        left: pattern.left.map(tile),
        right: pattern.right.map(tile),
      })
      height += pattern.left[0] + pattern.left[1]
    }
  }
  return groups
}
