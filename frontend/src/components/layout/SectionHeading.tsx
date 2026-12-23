import type { ReactNode, Ref } from 'react'

import { cn } from 'cn'

// A sentence-case title (sizes come from the base h1-h3 styles) with the short
// marigold rule underneath. Decorative only: the rule is hidden from readers.
export function SectionHeading({
  level = 2,
  className,
  children,
  ...heading
}: {
  level?: 1 | 2 | 3
  className?: string
  children: ReactNode
  // For a title that takes focus from a script.
  ref?: Ref<HTMLHeadingElement>
  tabIndex?: number
  'data-focus'?: string
}) {
  const Heading = `h${level}` as const

  return (
    // A long name in a title breaks rather than widening a phone's page.
    <div className={cn('min-w-0 wrap-anywhere', className)}>
      <Heading {...heading}>{children}</Heading>
      <div aria-hidden="true" className="mt-4 h-0.5 w-20 bg-marigold" />
    </div>
  )
}
