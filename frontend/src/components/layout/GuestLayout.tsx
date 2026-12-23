import { useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { Outlet } from 'react-router'

import { collagePhotos } from '@/content/collagePhotos'
import { guestNav } from '@/content/guestNav'
import { DESKTOP, REDUCED_MOTION } from '@/lib/mediaQueries'
import { useMediaQuery } from '@/lib/useMediaQuery'

import { PhotoCollage } from './PhotoCollage'
import { SiteFooter } from './SiteFooter'
import { SiteHeader } from './SiteHeader'

// The guest pages' frame (decision D19): the full-width header and stripe, the
// page in the middle, and the fig footer. On desktop the page sits between two
// photo-collage panes (20% each) that stay in view while it scrolls. Narrower
// screens never mount the panes, so they never download the photos. With no
// photos yet, there are no panes and the page is one centered column.
//
// Moving content beside the page needs a way to stop it (WCAG 2.2.2): the
// "Pause photos" toggle pauses both panes. Hovering doesn't. With reduced
// motion requested, the panes stand still and there is nothing to toggle.
export function GuestLayout() {
  const desktop = useMediaQuery(DESKTOP)
  const reducedMotion = useMediaQuery(REDUCED_MOTION)
  const [paused, setPaused] = useState(false)
  const panes = desktop && collagePhotos.length > 0
  const still = reducedMotion || paused

  return (
    <div className="flex min-h-svh flex-col">
      <SiteHeader links={guestNav} />
      {/* One wrapper and one <main> in both layouts, with the panes slotted
          beside it on desktop. Crossing the breakpoint (a resize, a tablet
          rotating) then never remounts the page, so a half-filled form survives. */}
      <div
        className={
          panes
            ? 'grid flex-1 grid-cols-[20%_minmax(0,1fr)_20%] items-start'
            : 'flex flex-1 flex-col'
        }
      >
        {panes && (
          <div className="sticky top-0 flex h-svh flex-col border-r border-line">
            <div className="absolute inset-0">
              <PhotoCollage
                photos={collagePhotos}
                direction="up"
                paused={still}
              />
            </div>
            {/* The pane starts below the header, so its bottom edge is off-screen
                until the page scrolls. `sticky bottom-3` keeps the toggle in view
                anyway, and back at the pane's bottom once it is. */}
            {!reducedMotion && (
              <button
                type="button"
                aria-pressed={paused}
                onClick={() => setPaused((p) => !p)}
                className="sticky bottom-3 z-10 mt-auto mb-3 ml-3 inline-flex h-11 items-center gap-2 self-start border border-field-border bg-bg px-4 text-xs font-semibold tracking-caps text-ink uppercase transition-colors hover:bg-lilac-wash"
              >
                {paused ? (
                  <Play aria-hidden="true" className="size-4" />
                ) : (
                  <Pause aria-hidden="true" className="size-4" />
                )}
                {paused ? 'Play photos' : 'Pause photos'}
              </button>
            )}
          </div>
        )}
        <main
          className={
            panes
              ? 'min-w-0 px-14 py-18'
              : 'mx-auto w-full max-w-content flex-1 px-4 py-12 min-[480px]:px-6 lg:py-18'
          }
        >
          <Outlet />
        </main>
        {panes && (
          <div className="sticky top-0 h-svh border-l border-line">
            <PhotoCollage
              photos={collagePhotos}
              direction="down"
              offset={2}
              paused={still}
            />
          </div>
        )}
      </div>
      <SiteFooter date="11.20.2027" location="Berthoud, Colorado" />
    </div>
  )
}
