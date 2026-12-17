import type { ReactNode } from 'react'

import { cn } from 'cn'

// A sentence-case title (sizes come from the base h1-h3 styles) with the short
// marigold rule underneath. Decorative only: the rule is hidden from readers.
export function SectionHeading({
  level = 2,
  className,
  children,
}: {
  level?: 1 | 2 | 3
  className?: string
  children: ReactNode
}) {
  const Heading = `h${level}` as const

  return (
    <div className={cn(className)}>
      <Heading>{children}</Heading>
      <div aria-hidden="true" className="mt-4 h-0.5 w-20 bg-marigold" />
    </div>
  )
}
