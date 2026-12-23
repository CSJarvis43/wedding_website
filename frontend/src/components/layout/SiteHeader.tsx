import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, NavLink } from 'react-router'

import { buttonVariants } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { TextButton } from '@/components/ui/text-link'
import { ApiError, apiGet, apiPost } from '@/lib/api'
import { resetHousehold } from '@/lib/household'
import { useHousehold } from '@/lib/useHousehold'

import { Monogram } from './Monogram'

export type NavLinkItem = { to: string; label: string }

// Only the server's own "nobody is signed in" counts.
const signedOut = () =>
  apiGet('/api/household/me').then(
    () => false,
    (error) => error instanceof ApiError && error.status === 401,
  )

// Who this browser is signed in as, with a way out for a borrowed phone or a tested link.
// Nothing renders while loading or when nobody is signed in (a 401), so the header is
// unchanged for everyone else.
function SignedInRow() {
  const queryClient = useQueryClient()
  const me = useHousehold()
  const signOut = useMutation({
    mutationFn: () => apiPost('/api/household/signout'),
    // A failed call mustn't leave a stale name on screen. But one that never got an answer may
    // never have arrived, so ask who is signed in before saying nobody is.
    onSettled: async (_, error) => {
      if (error && !(error instanceof ApiError) && !(await signedOut())) return
      await resetHousehold(queryClient)
    },
  })
  const unsent = signOut.isError && !(signOut.error instanceof ApiError)

  if (!me.data) return null
  return (
    <div className="min-w-0 basis-full text-sm wrap-anywhere text-ink-muted">
      Signed in as{' '}
      <span className="font-medium text-ink">{me.data.display_name}</span>{' '}
      <span aria-hidden="true">·</span>{' '}
      <TextButton disabled={signOut.isPending} onClick={() => signOut.mutate()}>
        {signOut.isPending ? 'Signing out…' : 'Not you? Sign out'}
      </TextButton>
      {unsent && (
        <ErrorNote role="alert" className="mt-2">
          Couldn&apos;t sign out. Check your connection and try again.
        </ErrorNote>
      )}
    </div>
  )
}

// Monogram left, links right, and a small primary RSVP button in the nav when
// `rsvpTo` is given (leave it out until there is an RSVP page). The
// five-color signature stripe sits directly under the header, so every page
// that uses the header gets it.
export function SiteHeader({
  links,
  rsvpTo,
  initials = ['Charlie', 'Catie'],
}: {
  links: NavLinkItem[]
  rsvpTo?: string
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
                    className="inline-flex min-h-11 items-center text-xs font-medium tracking-caps text-ink uppercase hover:text-lilac-deep aria-[current=page]:font-semibold aria-[current=page]:underline aria-[current=page]:decoration-marigold aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-8"
                  >
                    {link.label}
                  </NavLink>
                </li>
              ))}
              {rsvpTo ? (
                <li>
                  <Link to={rsvpTo} className={buttonVariants({ size: 'sm' })}>
                    RSVP
                  </Link>
                </li>
              ) : null}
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
