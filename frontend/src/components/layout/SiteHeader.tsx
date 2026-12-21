import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, NavLink } from 'react-router'

import { buttonVariants } from '@/components/ui/button'
import { apiPost } from '@/lib/api'
import { useHousehold } from '@/lib/useHousehold'

import { Monogram } from './Monogram'

export type NavLinkItem = { to: string; label: string }

// Who this browser is signed in as, with a way out for a borrowed phone or a tested link.
// Nothing renders while loading or when nobody is signed in (a 401), so the header is
// unchanged for everyone else.
function SignedInRow() {
  const queryClient = useQueryClient()
  const me = useHousehold()
  const signOut = useMutation({
    mutationFn: () => apiPost('/api/household/signout'),
    // Success or failure: a failed call mustn't leave a stale name on screen. resetQueries,
    // not removeQueries, which wouldn't tell mounted views (the address page) to update.
    onSettled: async () => {
      await queryClient.cancelQueries({ queryKey: ['household'] })
      await queryClient.resetQueries({ queryKey: ['household'] })
    },
  })

  if (!me.data) return null
  return (
    <div className="basis-full text-sm text-ink-muted">
      Signed in as{' '}
      <span className="font-medium text-ink">{me.data.display_name}</span>{' '}
      <span aria-hidden="true">·</span>{' '}
      <button
        type="button"
        disabled={signOut.isPending}
        onClick={() => signOut.mutate()}
        className="inline-flex min-h-11 items-center text-terracotta underline underline-offset-4 hover:text-terracotta-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lilac-deep"
      >
        {signOut.isPending ? 'Signing out…' : 'Not you? Sign out'}
      </button>
    </div>
  )
}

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
          <SignedInRow />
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
