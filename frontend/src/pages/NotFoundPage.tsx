import { Link } from 'react-router'

import { SectionHeading } from '@/components/layout/SectionHeading'
import { textLinkClass } from '@/components/ui/text-link'

// Any URL no route matches, shown inside the guest layout so the header and
// footer stay. Also covers links to pages not built yet, such as /rsvp.
export function NotFoundPage() {
  return (
    <div className="flex flex-col gap-6">
      <SectionHeading level={1}>Page not found</SectionHeading>
      <p className="max-w-prose">
        This page doesn't exist yet, or the link is out of date.
      </p>
      <p>
        <Link to="/" className={textLinkClass}>
          Back to the home page
        </Link>
      </p>
    </div>
  )
}
