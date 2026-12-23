import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'

import { ClaimDialog } from '@/components/registry/ClaimDialog'
import { RegistryItemCard } from '@/components/registry/RegistryItemCard'
import { UndoDialog } from '@/components/registry/UndoDialog'
import { SectionHeading } from '@/components/layout/SectionHeading'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { ErrorNote } from '@/components/ui/error-note'
import { Note } from '@/components/ui/note'
import { TextButton } from '@/components/ui/text-link'
import { isUnauthorized, resetHousehold, useMyClaims } from '@/lib/household'
import {
  fetchRegistryPage,
  REGISTRY_ITEMS_KEY,
  type Claim,
  type RegistryItem,
} from '@/lib/registry'
import { useHousehold, useSignedOut } from '@/lib/useHousehold'

// What the dialog is about. These are snapshots, kept until the next opening, since a refetch
// can change or drop the card.
type DialogSubject =
  | { kind: 'claim'; item: RegistryItem }
  // `claim` is the one to undo, and `mine` how many of the item are claimed in all.
  | {
      kind: 'undo'
      item: Pick<RegistryItem, 'id' | 'name'>
      claim: Claim
      mine: number
    }

// `openCount` gives each opening a clean start.
type DialogState = {
  open: boolean
  openCount: number
  subject: DialogSubject | null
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
    isFetching,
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
  const signedOut = useSignedOut(me)
  const household = signedOut ? undefined : me.data
  const claims = useMyClaims(household !== undefined)
  const myClaims = household && claims.isSuccess ? claims.data : undefined

  // The sign-in ended between /me and the claims. Once until claims load again, so a
  // disagreement between the two can't loop.
  const queryClient = useQueryClient()
  const claimsUnauthorized = isUnauthorized(claims.error)
  const resetDone = useRef(false)
  const claimsLoaded = claims.isSuccess
  useEffect(() => {
    if (claimsLoaded) resetDone.current = false
    if (!claimsUnauthorized || resetDone.current) return
    resetDone.current = true
    void resetHousehold(queryClient)
  }, [claimsLoaded, claimsUnauthorized, queryClient])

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

  // Claims on removed gifts, one entry per gift. They have no card to sit on.
  const removed = useMemo(() => {
    const gifts = new Map<number, string>()
    for (const claim of myClaims?.claims ?? []) {
      if (claim.removed_item_name !== undefined) {
        gifts.set(claim.item_id, claim.removed_item_name)
      }
    }
    return [...gifts].map(([id, name]) => ({ id, name }))
  }, [myClaims])

  // One dialog for the whole page, so it outlives the card it was opened from.
  const [dialog, setDialog] = useState<DialogState>({
    open: false,
    openCount: 0,
    subject: null,
  })
  const popup = useRef<HTMLDivElement>(null)
  // Where focus went when the dialog last closed.
  const returned = useRef<{ element: HTMLElement; itemId: number } | null>(null)
  const returnFocus = () => {
    if (!dialog.subject) return true
    const { id } = dialog.subject.item
    const actions =
      dialog.subject.kind === 'undo' ? ['undo', 'claim'] : ['claim', 'undo']
    const element =
      focusTarget(`${actions[0]}-${id}`) ??
      focusTarget(`${actions[1]}-${id}`) ??
      focusTarget(`gift-${id}`) ??
      focusTarget('page-title')
    returned.current = element && { element, itemId: id }
    return element ?? true
  }
  // A click or tap since then means the guest has moved on.
  useEffect(() => {
    const forget = () => {
      returned.current = null
    }
    document.addEventListener('pointerdown', forget, true)
    return () => document.removeEventListener('pointerdown', forget, true)
  }, [])
  // An answer that arrives after closing can remove what has focus, say the claim button.
  useEffect(() => {
    const last = returned.current
    if (!last || last.element.isConnected) return
    returned.current = null
    if (document.activeElement !== document.body) return
    const next = focusTarget(`gift-${last.itemId}`) ?? focusTarget('page-title')
    next?.focus({ preventScroll: true })
  })
  const openDialog = (subject: DialogSubject) => {
    returned.current = null
    // A changed link or a new admin session shows up before anything is claimed.
    void queryClient.invalidateQueries({ queryKey: ['household'] })
    setDialog(({ openCount }) => ({
      open: true,
      openCount: openCount + 1,
      subject,
    }))
  }
  // Undo takes back one claim: the latest, which has the highest id.
  const openUndo = (item: Pick<RegistryItem, 'id' | 'name'>) => {
    const own = myClaims?.claims.filter((c) => c.item_id === item.id) ?? []
    if (own.length === 0) return
    openDialog({
      kind: 'undo',
      item,
      claim: own.reduce((latest, c) => (c.id > latest.id ? c : latest)),
      mine: own.reduce((total, c) => total + c.quantity, 0),
    })
  }
  // The same state back when already closed, so closing twice doesn't render again.
  const closeDialog = () =>
    setDialog((state) => (state.open ? { ...state, open: false } : state))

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
  // while the list is loading or refreshing: loading more then would cancel a refresh, such as
  // the one after a claim. A new watcher reports straight away, so a marker still in view
  // keeps loading. Nor is it watched after a failure (so it doesn't retry in a loop; the button does).
  const sentinel = useRef<HTMLDivElement>(null)
  const pageCount = data?.pages.length ?? 0
  useEffect(() => {
    const marker = sentinel.current
    if (
      !marker ||
      typeof IntersectionObserver === 'undefined' ||
      !hasNextPage ||
      isFetching ||
      isFetchNextPageError
    ) {
      return
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void fetchNextPage()
    })
    observer.observe(marker)
    return () => observer.disconnect()
  }, [hasNextPage, isFetching, isFetchNextPageError, pageCount, fetchNextPage])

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
  } else if (items.length === 0 && removed.length > 0) {
    // Their claims are listed below, so "isn't up yet" would be wrong.
    body = null
  } else if (items.length === 0) {
    body = <p>The registry isn&apos;t up yet. Check back soon.</p>
  } else {
    body = (
      <>
        {myClaims?.hidden_for_admin ? (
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
        {/* Three across only when the column itself is wide: the photo panes narrow it. */}
        <div className="@container">
          <div className="grid gap-6 md:grid-cols-2 @5xl:grid-cols-3">
            {items.map((item) => (
              <RegistryItemCard
                key={item.id}
                item={item}
                mine={mine.get(item.id)}
                onClaim={() => openDialog({ kind: 'claim', item })}
                onUndo={household ? () => openUndo(item) : undefined}
              />
            ))}
          </div>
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
              disabled={isFetching}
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
      {removed.length > 0 ? (
        <section className="flex flex-col gap-4">
          <h2 id="removed-claims" className="text-2xl">
            Claimed, but no longer listed
          </h2>
          <ul aria-labelledby="removed-claims" className="border-t border-line">
            {removed.map((gift) => (
              <li
                key={gift.id}
                className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-b border-line bg-surface px-4 py-3"
              >
                <span className="min-w-0 wrap-anywhere text-ink">
                  {gift.name}
                  <span className="block text-ink-muted">
                    Quantity {mine.get(gift.id)}
                  </span>
                </span>
                <TextButton
                  aria-label={`Undo ${gift.name}`}
                  data-focus={`undo-${gift.id}`}
                  onClick={() => openUndo(gift)}
                >
                  Undo
                </TextButton>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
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
          {dialog.subject?.kind === 'claim' ? (
            <ClaimDialog
              key={dialog.openCount}
              item={dialog.subject.item}
              onClose={closeDialog}
            />
          ) : null}
          {dialog.subject?.kind === 'undo' ? (
            <UndoDialog
              key={dialog.openCount}
              item={dialog.subject.item}
              claim={dialog.subject.claim}
              mine={dialog.subject.mine}
              adminHidden={claims.data?.hidden_for_admin ?? false}
              onClose={closeDialog}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}
