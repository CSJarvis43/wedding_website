import { Outlet } from 'react-router'

import { collagePhotos } from '@/content/collagePhotos'
import { guestNav } from '@/content/guestNav'
import { DESKTOP } from '@/lib/mediaQueries'
import { useMediaQuery } from '@/lib/useMediaQuery'

import { PhotoCollage } from './PhotoCollage'
import { SiteFooter } from './SiteFooter'
import { SiteHeader } from './SiteHeader'

// The guest pages' frame (decision D18): the full-width header and stripe, the
// page in the middle, and the fig footer. On desktop the page sits between two
// photo-collage panes (20% each) that stay in view while it scrolls. Narrower
// screens never mount the panes, so they never download the photos.
export function GuestLayout() {
  const desktop = useMediaQuery(DESKTOP)

  return (
    <div className="flex min-h-svh flex-col">
      <SiteHeader links={guestNav} rsvpTo="/rsvp" />
      {desktop ? (
        <div className="grid flex-1 grid-cols-[20%_minmax(0,1fr)_20%] items-start">
          <div className="sticky top-0 h-svh border-r border-line">
            <PhotoCollage photos={collagePhotos} direction="up" />
          </div>
          <main className="min-w-0 px-14 py-18">
            <Outlet />
          </main>
          <div className="sticky top-0 h-svh border-l border-line">
            <PhotoCollage photos={collagePhotos} direction="down" offset={2} />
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
