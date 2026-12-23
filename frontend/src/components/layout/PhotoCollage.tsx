import { useState } from 'react'

import { cn } from 'cn'

import { buildCollage, type CollagePhoto, type CollageTile } from './collage'

// One side pane of the guest layout: a collage of the couple's photos that
// drifts up or down. The set is drawn twice so a -50% translate loops with no
// seam. Decorative only, so it is hidden from assistive technology.
export function PhotoCollage({
  photos,
  direction,
  paused = false,
  offset = 0,
}: {
  photos: CollagePhoto[]
  direction: 'up' | 'down'
  paused?: boolean
  offset?: number
}) {
  const groups = buildCollage(photos, offset)

  return (
    <div
      data-slot="photo-collage"
      data-direction={direction}
      data-paused={paused || undefined}
      aria-hidden="true"
      className="h-full overflow-hidden"
    >
      <div
        data-slot="collage-track"
        className={cn(
          // Paused by the pane's data-paused attribute, so one source drives
          // both the marker and the CSS that stops the drift.
          'flex flex-col will-change-transform in-data-paused:[animation-play-state:paused] motion-reduce:animate-none',
          direction === 'up' ? 'animate-drift-up' : 'animate-drift-down',
        )}
      >
        {[0, 1].map((copy) => (
          <div key={copy} className="flex flex-col gap-3 px-3 py-1.5">
            {groups.map((group, i) =>
              group.kind === 'wide' ? (
                <Tile key={group.tile.key} tile={group.tile} />
              ) : (
                <div key={`pair-${i}`} className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-3">
                    {group.left.map((tile) => (
                      <Tile key={tile.key} tile={tile} />
                    ))}
                  </div>
                  <div className="flex flex-col gap-3">
                    {group.right.map((tile) => (
                      <Tile key={tile.key} tile={tile} />
                    ))}
                  </div>
                </div>
              ),
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function Tile({ tile }: { tile: CollageTile }) {
  const [failed, setFailed] = useState(false)

  if (!tile.photo) {
    return (
      <div
        data-slot="collage-placeholder"
        style={{ height: tile.height }}
        className="flex shrink-0 items-center justify-center bg-sage-wash text-[11px] font-medium tracking-caps text-ink-muted uppercase"
      >
        Photo
      </div>
    )
  }
  if (failed) {
    // Without this, browsers draw their broken-image icon in the tile.
    return (
      <div
        data-slot="collage-failed"
        style={{ height: tile.height }}
        className="shrink-0 bg-sage-wash"
      />
    )
  }
  return (
    <img
      src={tile.photo.src}
      alt=""
      loading="lazy"
      decoding="async"
      style={{ height: tile.height }}
      onError={() => setFailed(true)}
      // The wash shows while a photo loads.
      className="w-full shrink-0 bg-sage-wash object-cover"
    />
  )
}
