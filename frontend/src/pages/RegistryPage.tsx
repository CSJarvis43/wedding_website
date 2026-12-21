import { useInfiniteQuery } from '@tanstack/react-query'
import { CircleAlert } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'

import { RegistryItemCard } from '@/components/registry/RegistryItemCard'
import { SectionHeading } from '@/components/layout/SectionHeading'
import { Button } from '@/components/ui/button'
import {
  fetchRegistryPage,
  REGISTRY_ITEMS_KEY,
  type RegistryItem,
} from '@/lib/registry'

function ErrorNote({ children }: { children: string }) {
  return (
    <p
      role="alert"
      className="flex items-start gap-2 border-l-2 border-fig pl-3 text-ink"
    >
      <CircleAlert aria-hidden="true" className="mt-1 size-4 shrink-0" />
      {children}
    </p>
  )
}

// The public registry: open to everyone, signed in or not. Ten items at a time, more as the
// guest scrolls, with a "Show more" button for keyboards and browsers without scroll watching.
// The guest layout provides <main>.
export function RegistryPage() {
  const {
    data,
    isPending,
    isError,
    isFetchNextPageError,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    refetch,
  } = useInfiniteQuery({
    queryKey: REGISTRY_ITEMS_KEY,
    queryFn: ({ pageParam }) => fetchRegistryPage(pageParam),
    initialPageParam: 0,
    getNextPageParam: (last) => last.next_offset ?? undefined,
  })

  // Offset paging can repeat an item if the list changes mid-scroll, so keep the first of each.
  const items = useMemo(() => {
    const seen = new Set<number>()
    const all: RegistryItem[] = []
    for (const page of data?.pages ?? []) {
      for (const item of page.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id)
          all.push(item)
        }
      }
    }
    return all
  }, [data])

  // Watch a marker after the list and load more when it scrolls into view. It isn't watched
  // while a page is loading (a new watcher reports straight away, so a marker still in view
  // keeps loading) or after a failure (so it doesn't retry in a loop; the button does).
  const sentinel = useRef<HTMLDivElement>(null)
  const pageCount = data?.pages.length ?? 0
  useEffect(() => {
    const marker = sentinel.current
    if (
      !marker ||
      typeof IntersectionObserver === 'undefined' ||
      !hasNextPage ||
      isFetchingNextPage ||
      isFetchNextPageError
    ) {
      return
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void fetchNextPage()
    })
    observer.observe(marker)
    return () => observer.disconnect()
  }, [
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    pageCount,
    fetchNextPage,
  ])

  let body
  if (isPending) {
    body = <p className="text-ink-muted">Loading…</p>
  } else if (isError && !data) {
    body = (
      <div className="flex flex-col items-start gap-6">
        <ErrorNote>Couldn&apos;t load the registry. Try again.</ErrorNote>
        <Button onClick={() => void refetch()}>Try again</Button>
      </div>
    )
  } else if (items.length === 0) {
    body = <p>The registry isn&apos;t up yet. Check back soon.</p>
  } else {
    body = (
      <>
        <div className="grid gap-6 md:grid-cols-2">
          {items.map((item) => (
            <RegistryItemCard key={item.id} item={item} />
          ))}
        </div>
        {hasNextPage ? (
          <div ref={sentinel} className="flex flex-col items-start gap-4">
            {isFetchNextPageError ? (
              <ErrorNote>Couldn&apos;t load more. Try again.</ErrorNote>
            ) : null}
            <Button
              variant="secondary"
              disabled={isFetchingNextPage}
              onClick={() => void fetchNextPage()}
            >
              {isFetchingNextPage ? 'Loading…' : 'Show more'}
            </Button>
          </div>
        ) : null}
      </>
    )
  }

  return (
    <div className="flex flex-col gap-8">
      <SectionHeading level={1}>Registry</SectionHeading>
      {body}
    </div>
  )
}
