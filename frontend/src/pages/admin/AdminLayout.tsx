import type { ReactNode } from 'react'

import { Monogram } from '@/components/layout/Monogram'
import { SiteFooter } from '@/components/layout/SiteFooter'

// The admin pages' frame: monogram header, signature stripe, a denser content column
// (style guide section 5), room for header actions such as Log out, and the fig footer.
export function AdminLayout({
  actions,
  children,
}: {
  actions?: ReactNode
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
      </header>
      <div aria-hidden="true" className="signature-stripe" />
      <main className="mx-auto w-full max-w-content flex-1 px-4 py-8 text-[15px] min-[480px]:px-6 md:py-12">
        {children}
      </main>
      <SiteFooter date="11.20.2027" location="Berthoud, Colorado" />
    </div>
  )
}
