import { cn } from 'cn'
import { type ReactNode, useRef } from 'react'
import { Link, useLocation } from 'react-router'

import { Monogram } from '@/components/layout/Monogram'
import { SiteFooter } from '@/components/layout/SiteFooter'
import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'

import { useLogout } from './useLogout'

// Each section and the paths that belong to it. Households also owns the pages reached
// from its list, so NavLink's own prefix matching won't do.
const SECTIONS = [
  {
    to: '/admin',
    label: 'Households',
    owns: /^\/admin(\/(households\/[^/]+|import(\/postable)?|removed))?\/?$/,
  },
  { to: '/admin/registry', label: 'Registry', owns: /^\/admin\/registry\/?$/ },
]

function AdminNav() {
  const { pathname } = useLocation()

  return (
    <nav aria-label="Admin">
      <ul className="flex gap-x-4 min-[480px]:gap-x-6">
        {SECTIONS.map(({ to, label, owns }) => {
          const current = owns.test(pathname)
          return (
            <li key={to}>
              <Link
                to={to}
                aria-current={current ? 'page' : undefined}
                className={cn(
                  'inline-flex min-h-11 items-center border-b-2 text-xs tracking-caps text-ink uppercase hover:text-lilac-deep',
                  current
                    ? 'border-marigold font-semibold'
                    : 'border-transparent font-medium',
                )}
              >
                {label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

// The admin pages' frame: monogram header, signature stripe, a denser content column
// (style guide section 5) and the fig footer.
export function AdminLayout({
  nav = false,
  children,
}: {
  // Signed-in pages show the section links and Log out. The login page doesn't.
  nav?: boolean
  children: ReactNode
}) {
  const logout = useLogout()
  // Two clicks in one tick both see the mutation idle.
  const leaving = useRef(false)
  function logOut() {
    if (leaving.current) return
    leaving.current = true
    logout.mutate(undefined, {
      onSettled: () => {
        leaving.current = false
      },
    })
  }

  return (
    <div className="flex min-h-svh flex-col">
      <header>
        <div className="mx-auto flex max-w-content flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3 min-[480px]:px-6">
          <span className="inline-flex min-h-11 items-center gap-3 text-2xl whitespace-nowrap text-ink">
            <Monogram />
            <span className="text-xs font-medium tracking-caps text-sage-deep uppercase">
              Admin
            </span>
          </span>
          {nav && (
            // Too wide to sit beside the monogram on a phone, so it wraps under it.
            <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 min-[480px]:gap-x-6">
              <AdminNav />
              <Button
                variant="secondary"
                size="sm"
                className="min-h-11 px-4 min-[480px]:px-5"
                disabled={logout.isPending}
                // Stays focusable while it's out, so a failure doesn't drop the focus.
                focusableWhenDisabled
                onClick={logOut}
              >
                Log out
              </Button>
            </div>
          )}
        </div>
      </header>
      <div aria-hidden="true" className="signature-stripe" />
      <main className="mx-auto w-full max-w-content flex-1 px-4 py-8 text-[15px] min-[480px]:px-6 md:py-12">
        {logout.isError && (
          <ErrorNote role="alert" className="mb-6">
            Couldn&apos;t log out. Try again.
          </ErrorNote>
        )}
        {children}
      </main>
      <SiteFooter date="11.20.2027" location="Berthoud, Colorado" />
    </div>
  )
}
