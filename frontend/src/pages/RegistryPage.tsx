import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'

import { ClaimDialog } from '@/components/registry/ClaimDialog'
import { RegistryItemCard } from '@/components/registry/RegistryItemCard'
import { SectionHeading } from '@/components/layout/SectionHeading'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { ErrorNote } from '@/components/ui/error-note'
import { Note } from '@/components/ui/note'
import {
  isSignedOut,
  isUnauthorized,
  resetHousehold,
  useMyClaims,
} from '@/lib/household'
import {
  fetchRegistryPage,
  REGISTRY_ITEMS_KEY,
  type RegistryItem,
} from '@/lib/registry'
import { useHousehold } from '@/lib/useHousehold'

// What the dialog is about. The item is a snapshot, kept until the next opening, since a
// refetch can change or drop its card. `openCount` gives each opening a clean start.
type DialogState = {
  open: boolean
  openCount: number
  item: RegistryItem | null
}

const focusTarget = (name: string) =>
  document.querySelector<HTMLElement>(`[data-focus="${name}"]`)

// The public registry: open to everyone, signed in or not. A signed-in household also sees
// what it has claimed. Ten items at a time, more as the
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

  const me = useHousehold()
  const signedOut = isSignedOut(me)
  const household = signedOut ? undefined : me.data
  const claims = useMyClaims(household !== undefined)
  const myClaims = household && claims.isSuccess ? claims.data : undefined

  // The sign-in ended between /me and the claims. Once only, so a disagreement can't loop.
  const queryClient = useQueryClient()
  const claimsUnauthorized = isUnauthorized(claims.error)
  const resetDone = useRef(false)
  useEffect(() => {
    if (!claimsUnauthorized || resetDone.current) return
    resetDone.current = true
    void resetHousehold(queryClient)
  }, [claimsUnauthorized, queryClient])

  // How many of each item the household has claimed.
  const mine = useMemo(() => {
    const totals = new Map<number, number>()
    for (const claim of myClaims?.claims ?? []) {
      totals.set(
        claim.item_id,
        (totals.get(claim.item_id) ?? 0) + claim.quantity,
      )
    }
    return totals
  }, [myClaims])

  // One dialog for the whole page, so it outlives the card it was opened from.
  const [dialog, setDialog] = useState<DialogState>({
    open: false,
    openCount: 0,
    item: null,
  })
  const popup = useRef<HTMLDivElement>(null)
  // Where focus went when the dialog last closed.
  const returned = useRef<{ element: HTMLElement; itemId: number } | null>(null)
  const returnFocus = () => {
    if (!dialog.item) return true
    const { id } = dialog.item
    const element =
      focusTarget(`claim-${id}`) ??
      focusTarget(`undo-${id}`) ??
      focusTarget(`gift-${id}`) ??
      focusTarget('page-title')
    returned.current = element && { element, itemId: id }
    return element ?? true
  }
  // An answer that arrives after closing can remove what has focus, say the claim button.
  useEffect(() => {
    const last = returned.current
    if (!last || last.element.isConnected) return
    returned.current = null
    if (document.activeElement !== document.body) return
    const next = focusTarget(`gift-${last.itemId}`) ?? focusTarget('page-title')
    next?.focus({ preventScroll: true })
  })
  const openClaim = (item: RegistryItem) => {
    returned.current = null
    // A changed link or a new admin session shows up before anything is claimed.
    void queryClient.invalidateQueries({ queryKey: ['household'] })
    setDialog(({ openCount }) => ({
      open: true,
      openCount: openCount + 1,
      item,
    }))
  }
  const closeDialog = () => setDialog((state) => ({ ...state, open: false }))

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
        <ErrorNote role="alert">
          Couldn&apos;t load the registry. Try again.
        </ErrorNote>
        <Button onClick={() => void refetch()}>Try again</Button>
      </div>
    )
  } else if (items.length === 0) {
    body = <p>The registry isn&apos;t up yet. Check back soon.</p>
  } else {
    body = (
      <>
        {signedOut ? (
          <Note>To claim a gift, open the personal link we sent you.</Note>
        ) : myClaims?.hidden_for_admin ? (
          <Note>
            You&apos;re signed in to the admin dashboard, so claims are hidden
            here.
          </Note>
        ) : null}
        {household && claims.isError && !claimsUnauthorized ? (
          <div className="flex flex-col items-start gap-6">
            <ErrorNote role="alert">
              Couldn&apos;t load your claims. Try again.
            </ErrorNote>
            <Button variant="secondary" onClick={() => void claims.refetch()}>
              Try again
            </Button>
          </div>
        ) : null}
        <div className="grid gap-6 md:grid-cols-2">
          {items.map((item) => (
            <RegistryItemCard
              key={item.id}
              item={item}
              mine={mine.get(item.id)}
              onClaim={household ? () => openClaim(item) : undefined}
            />
          ))}
        </div>
        {hasNextPage ? (
          <div ref={sentinel} className="flex flex-col items-start gap-4">
            {isFetchNextPageError ? (
              <ErrorNote role="alert">
                Couldn&apos;t load more. Try again.
              </ErrorNote>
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
      <SectionHeading level={1} tabIndex={-1} data-focus="page-title">
        Registry
      </SectionHeading>
      {body}
      <Dialog
        open={dialog.open}
        onOpenChange={(open) => {
          if (!open) closeDialog()
        }}
      >
        <DialogContent
          ref={popup}
          // The step's title, not the first button.
          initialFocus={() => popup.current?.querySelector('h2') ?? true}
          finalFocus={returnFocus}
        >
          {dialog.item ? (
            <ClaimDialog
              key={dialog.openCount}
              item={dialog.item}
              onClose={closeDialog}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}
