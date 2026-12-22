import { cn } from 'cn'
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router'

import { Monogram } from '@/components/layout/Monogram'
import { SiteFooter } from '@/components/layout/SiteFooter'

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
      <ul className="mx-auto flex max-w-content gap-6 px-4 pb-1 min-[480px]:px-6">
        {SECTIONS.map(({ to, label, owns }) => {
          const current = owns.test(pathname)
          return (
            <li key={to}>
              <Link
                to={to}
                aria-current={current ? 'page' : undefined}
                className={cn(
                  'inline-flex min-h-11 items-center border-b-2 text-xs font-medium tracking-caps text-ink uppercase hover:text-lilac-deep',
                  current ? 'border-lilac-deep' : 'border-transparent',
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
// (style guide section 5), room for header actions such as Log out, and the fig footer.
export function AdminLayout({
  actions,
  nav = false,
  children,
}: {
  actions?: ReactNode
  // Signed-in pages show the section links. The login page doesn't.
  nav?: boolean
  children: ReactNode
}) {
  return (
    <div className="flex min-h-svh flex-col">
      <header>
        <div className="mx-auto flex max-w-content items-center justify-between gap-6 px-4 py-3 min-[480px]:px-6">
          <span className="inline-flex min-h-11 items-center gap-3 text-2xl text-ink">
            <Monogram />
            <span className="text-xs font-medium tracking-caps text-sage-deep uppercase">
              Admin
            </span>
          </span>
          {actions}
        </div>
        {nav && <AdminNav />}
      </header>
      <div aria-hidden="true" className="signature-stripe" />
      <main className="mx-auto w-full max-w-content flex-1 px-4 py-8 text-[15px] min-[480px]:px-6 md:py-12">
        {children}
      </main>
      <SiteFooter date="11.20.2027" location="Berthoud, Colorado" />
    </div>
  )
}
