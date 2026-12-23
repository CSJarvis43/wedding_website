import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { buttonVariants } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from '@/components/ui/card'
import { TextLink } from '@/components/ui/text-link'

const VENUE_ADDRESS = '619 E County Rd 8, Berthoud, CO 80513'
const VENUE_MAP = `https://www.google.com/maps/search/?api=1&query=${VENUE_ADDRESS.replaceAll(' ', '+')}`

function LinkCard({
  tone,
  title,
  to,
  action,
  children,
}: {
  tone: 'sage' | 'lilac'
  title: string
  to: string
  action: string
  children: ReactNode
}) {
  return (
    <Card tone={tone}>
      <CardHeader>
        <h2 className="text-2xl leading-snug md:text-[30px]">{title}</h2>
        <CardDescription>{children}</CardDescription>
      </CardHeader>
      {/* Along the bottom, so the buttons line up when the cards sit side by side. */}
      <CardContent className="mt-auto">
        <Link to={to} className={buttonVariants({ size: 'sm' })}>
          {action}
        </Link>
      </CardContent>
    </Card>
  )
}

// The guest layout provides <main>, the header and the footer.
export function HomePage() {
  return (
    <div className="@container flex flex-col gap-10 md:gap-14">
      <section>
        <p className="mb-5 text-sm font-medium tracking-caps text-terracotta uppercase md:text-base md:tracking-[0.3em]">
          Saturday · 11.20.2027
        </p>
        <h1 className="text-[52px] leading-[0.98] md:text-[88px]">
          Charlie <em className="text-lilac-deep">&amp;</em> Catie{' '}
          <span className="mt-2 block text-[34px] leading-[1.1] md:mt-3 md:text-[48px]">
            are getting married
          </span>
        </h1>
        <div aria-hidden="true" className="mt-6 mb-4 h-0.5 w-20 bg-marigold" />
        <TextLink href={VENUE_MAP}>{VENUE_ADDRESS}</TextLink>
      </section>

      {/* Side by side once the column, not the screen, has room for both. */}
      <div className="grid gap-6 @xl:grid-cols-2">
        <LinkCard
          tone="sage"
          title="Your address"
          to="/address"
          action="Add your address"
        >
          Tell us where to mail your invitation.
        </LinkCard>
        <LinkCard
          tone="lilac"
          title="Our registry"
          to="/registry"
          action="See the registry"
        >
          Gift ideas, if you would like them.
        </LinkCard>
      </div>

      <p className="border-t border-line pt-6 text-ink-muted">
        The schedule, travel tips and RSVP will be here closer to the day.
      </p>
    </div>
  )
}
