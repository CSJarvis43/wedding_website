import { Link, NavLink } from 'react-router'

import { buttonVariants } from '@/components/ui/button'

import { Monogram } from './Monogram'

export type NavLinkItem = { to: string; label: string }

// Monogram left, links right, small primary RSVP button in the nav. The
// five-color signature stripe sits directly under the header, so every page
// that uses the header gets it.
export function SiteHeader({
  links,
  rsvpTo,
  initials = ['Charlie', 'Catie'],
}: {
  links: NavLinkItem[]
  rsvpTo: string
  initials?: [string, string]
}) {
  return (
    <>
      <header>
        <div className="mx-auto flex max-w-content flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 min-[480px]:px-6">
          <Link
            to="/"
            aria-label={`${initials[0]} & ${initials[1]}, home`}
            className="inline-flex min-h-11 items-center text-2xl text-ink"
          >
            <Monogram initials={initials} />
          </Link>
          <nav aria-label="Main">
            <ul className="flex flex-wrap items-center gap-x-6 gap-y-1">
              {links.map((link) => (
                <li key={link.to}>
                  <NavLink
                    to={link.to}
                    className="inline-flex min-h-11 items-center text-xs font-medium tracking-caps text-ink uppercase hover:text-lilac-deep aria-[current=page]:underline aria-[current=page]:decoration-marigold aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-8"
                  >
                    {link.label}
                  </NavLink>
                </li>
              ))}
              <li>
                <Link to={rsvpTo} className={buttonVariants({ size: 'sm' })}>
                  RSVP
                </Link>
              </li>
            </ul>
          </nav>
        </div>
      </header>
      <div
        data-slot="signature-stripe"
        aria-hidden="true"
        className="signature-stripe"
      />
    </>
  )
}
