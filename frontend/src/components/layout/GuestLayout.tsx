import { useState } from 'react'
import { Outlet } from 'react-router'

import { collagePhotos } from '@/content/collagePhotos'
import { guestNav } from '@/content/guestNav'
import { DESKTOP, REDUCED_MOTION } from '@/lib/mediaQueries'
import { useMediaQuery } from '@/lib/useMediaQuery'

import { PhotoCollage } from './PhotoCollage'
import { SiteFooter } from './SiteFooter'
import { SiteHeader } from './SiteHeader'

// The guest pages' frame (decision D18): the full-width header and stripe, the
// page in the middle, and the fig footer. On desktop the page sits between two
// photo-collage panes (20% each) that stay in view while it scrolls. Narrower
// screens never mount the panes, so they never download the photos.
//
// Moving content beside the page needs a way to stop it (WCAG 2.2.2): the
// "Pause photos" toggle pauses both panes. Hovering doesn't. With reduced
// motion requested, the panes stand still and there is nothing to toggle.
export function GuestLayout() {
  const desktop = useMediaQuery(DESKTOP)
  const reducedMotion = useMediaQuery(REDUCED_MOTION)
  const [paused, setPaused] = useState(false)
  const still = reducedMotion || paused

  return (
    <div className="flex min-h-svh flex-col">
      <SiteHeader links={guestNav} rsvpTo="/rsvp" />
      {desktop ? (
        <div className="grid flex-1 grid-cols-[20%_minmax(0,1fr)_20%] items-start">
          <div className="sticky top-0 h-svh border-r border-line">
            <PhotoCollage
              photos={collagePhotos}
              direction="up"
              paused={still}
            />
            {!reducedMotion && (
              <button
                type="button"
                aria-pressed={paused}
                onClick={() => setPaused((p) => !p)}
                className="absolute bottom-3 left-3 z-10"
              >
                {paused ? 'Play photos' : 'Pause photos'}
              </button>
            )}
          </div>
          <main className="min-w-0 px-14 py-18">
            <Outlet />
          </main>
          <div className="sticky top-0 h-svh border-l border-line">
            <PhotoCollage
              photos={collagePhotos}
              direction="down"
              offset={2}
              paused={still}
            />
          </div>
        </div>
      ) : (
        <main className="w-full flex-1 px-4 py-12 min-[480px]:px-6">
          <Outlet />
        </main>
      )}
      <SiteFooter date="11.20.2027" location="[City, State]" />
    </div>
  )
}
