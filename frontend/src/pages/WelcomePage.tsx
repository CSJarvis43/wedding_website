import { useQuery } from '@tanstack/react-query'
import { CircleAlert } from 'lucide-react'

import { SectionHeading } from '@/components/layout/SectionHeading'
import { Button } from '@/components/ui/button'
import { ApiError, apiGet } from '@/lib/api'

type HouseholdMe = { display_name: string }

// Where a guest lands after opening their personal link. A placeholder hub: the address form
// (#64) and later pages link from here. The guest layout provides <main>.
export function WelcomePage() {
  const me = useQuery({
    queryKey: ['household', 'me'],
    queryFn: () => apiGet<HouseholdMe>('/api/household/me'),
  })

  if (me.isPending) return <p className="text-ink-muted">Loading…</p>

  if (me.error instanceof ApiError && me.error.status === 401) {
    return (
      <p className="max-w-prose">
        Open the personal link we sent you to continue.
      </p>
    )
  }

  if (me.isError) {
    return (
      <div className="flex flex-col items-start gap-6">
        <p
          role="alert"
          className="flex items-start gap-2 border-l-2 border-fig pl-3 text-ink"
        >
          <CircleAlert aria-hidden="true" className="mt-1 size-4 shrink-0" />
          Couldn&apos;t load your invitation. Try again.
        </p>
        <Button onClick={() => void me.refetch()}>Try again</Button>
      </div>
    )
  }

  return (
    <SectionHeading level={1}>Welcome, {me.data.display_name}</SectionHeading>
  )
}
