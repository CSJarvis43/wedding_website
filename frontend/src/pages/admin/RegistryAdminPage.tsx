import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronUp, Lock } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'

import { AdminItemForm } from '@/components/registry/AdminItemForm'
import {
  Claimers,
  ItemPicture,
  MarkLines,
  MarkStep,
} from '@/components/registry/AdminItemRow'
import { SectionHeading } from '@/components/layout/SectionHeading'
import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { Note } from '@/components/ui/note'
import { TextButton } from '@/components/ui/text-link'
import { MaybeSavedError } from '@/lib/lostAnswer'
import { ApiError } from '@/lib/api'
import {
  type AdminItem,
  type AdminRegistry,
  changesTo,
  createItem,
  deleteItem,
  formatDate,
  formatPrice,
  getAdminItems,
  type ItemInput,
  markCovered,
  onlyLeft,
  REGISTRY_ADMIN_KEY,
  REGISTRY_ITEMS_KEY,
  removeMark,
  saveOrder,
  updateItem,
} from '@/lib/registry'
import { useLoginRedirect } from '@/lib/useLoginRedirect'

import { AdminLayout } from './AdminLayout'
import { useFocusRequest } from './useFocusRequest'

const isGone = (error: unknown) =>
  error instanceof ApiError && error.status === 404
const isUnauthorized = (error: unknown) =>
  error instanceof ApiError && error.status === 401

// `left` is what the step offered when it was sent.
type MarkRequest = { id: number; quantity: number; left: number }

type Unmark = { itemId: number; markId: number; others: number[] }

// Which item a reorder moved, and which way, for giving the focus back.
type Reorder = { ids: number[]; id: number; step: -1 | 1 }

// The one inline question open on the page.
type Step = { id: number; step: 'remove' | 'mark' }

// How many more can be marked. Never below 0, even when over-claimed.
const stillWanted = (item: AdminItem) =>
  Math.max(item.desired - item.claimed, 0)

const HEADING = 'items-heading'
const ADD_FORM = 'add'
const editForm = (id: number) => `edit-form-${id}`

const ROW = 'border-b border-line bg-surface px-4 py-3'

// Plain ink arrows, with no border.
const ARROW =
  'border-transparent text-ink hover:border-transparent hover:bg-lilac-wash hover:text-ink disabled:opacity-30 data-disabled:opacity-30'

function ItemRow({
  item,
  first,
  last,
  moving,
  onMove,
  onEdit,
  confirming,
  markStep,
  marksBusy,
  markError,
  unmarkFailed,
  onUnmark,
  onAskMark,
  onAskRemove,
  onRemove,
  onCancelRemove,
  removing,
  removeFailed,
  saving,
}: {
  item: AdminItem
  first: boolean
  last: boolean
  moving: boolean
  onMove: (step: -1 | 1) => void
  onEdit: () => void
  // Which question is open in this row, if either.
  confirming: boolean
  markStep: ReactNode
  // A mark is being saved somewhere on the page.
  marksBusy: boolean
  // What to say under the row about a mark that failed, if the open step isn't saying it.
  markError: string | null
  unmarkFailed: boolean
  onUnmark: (markId: number) => void
  onAskMark: () => void
  onAskRemove: () => void
  onRemove: () => void
  onCancelRemove: () => void
  removing: boolean
  removeFailed: boolean
  // Another item's edit is being saved.
  saving: boolean
}) {
  const questionId = `remove-question-${item.id}`
  const marked = item.admin_marks.reduce((sum, mark) => sum + mark.quantity, 0)

  return (
    <li className={ROW}>
      <div className="flex items-start gap-3">
        <ItemPicture key={item.image_url} url={item.image_url} />
        <div className="min-w-0 flex-1">
          <h3 className="text-xl wrap-anywhere">{item.name}</h3>
          {item.note && (
            <p className="wrap-anywhere text-ink-muted">{item.note}</p>
          )}
          <p className="flex flex-wrap gap-x-4 text-ink">
            {item.price_cents !== null && (
              <span className="font-medium">
                {formatPrice(item.price_cents)}
              </span>
            )}
            <span>
              {item.claimed} of {item.desired} claimed
            </span>
          </p>
        </div>
      </div>
      {item.admin_marks.length > 0 && (
        <MarkLines item={item} disabled={marksBusy} onRemove={onUnmark} />
      )}
      {item.over_claimed && (
        <ErrorNote className="mt-2">
          {item.claimed - item.desired} more claimed than you asked for
        </ErrorNote>
      )}
      {markStep ? (
        <div key="mark" className="mt-2">
          {markStep}
        </div>
      ) : confirming ? (
        // Keyed, so React doesn't reuse an action button as Cancel (no autoFocus then).
        <div key="confirm" className="mt-2 flex flex-wrap items-center gap-3">
          <p id={questionId} className="min-w-0 wrap-anywhere text-ink">
            Remove {item.name}?
            {/* Says that claims would be lost from view, never whose. */}
            {item.claimed > marked &&
              ' Its claims are kept, and it moves to "Removed gifts".'}
          </p>
          <Button
            size="sm"
            data-focus={`confirm-${item.id}`}
            aria-describedby={questionId}
            pending={removing}
            pendingLabel="Removing…"
            focusableWhenDisabled
            onClick={onRemove}
          >
            Confirm
          </Button>
          <TextButton
            // The Remove button is gone, so put the focus on the safe choice.
            autoFocus
            aria-describedby={questionId}
            // The request can't be recalled, so don't offer to.
            disabled={removing}
            onClick={onCancelRemove}
          >
            Cancel
          </TextButton>
        </div>
      ) : (
        <div
          key="actions"
          className="mt-2 flex flex-wrap items-center gap-x-1 min-[480px]:gap-x-4"
        >
          <Button
            variant="secondary"
            size="icon"
            className={ARROW}
            aria-label={`Move ${item.name} up`}
            data-focus={`up-${item.id}`}
            disabled={first || moving}
            onClick={() => onMove(-1)}
          >
            <ChevronUp aria-hidden="true" />
          </Button>
          <Button
            variant="secondary"
            size="icon"
            className={ARROW}
            aria-label={`Move ${item.name} down`}
            data-focus={`down-${item.id}`}
            disabled={last || moving}
            onClick={() => onMove(1)}
          >
            <ChevronDown aria-hidden="true" />
          </Button>
          {stillWanted(item) > 0 && (
            <TextButton
              aria-label={`Mark covered: ${item.name}`}
              data-focus={`mark-${item.id}`}
              disabled={marksBusy}
              onClick={onAskMark}
            >
              Mark covered
            </TextButton>
          )}
          <TextButton
            aria-label={`Edit ${item.name}`}
            data-focus={`edit-${item.id}`}
            className="min-w-11 justify-center"
            disabled={saving}
            onClick={onEdit}
          >
            Edit
          </TextButton>
          <TextButton
            aria-label={`Remove ${item.name}`}
            data-focus={`remove-${item.id}`}
            onClick={onAskRemove}
          >
            Remove
          </TextButton>
        </div>
      )}
      {removeFailed && (
        <ErrorNote role="alert" className="mt-2">
          Couldn&apos;t remove the item. Try again.
        </ErrorNote>
      )}
      {markError && (
        <ErrorNote role="alert" className="mt-2">
          {markError}
        </ErrorNote>
      )}
      {unmarkFailed && (
        <ErrorNote role="alert" className="mt-2">
          Couldn&apos;t remove the mark. Try again.
        </ErrorNote>
      )}
      {item.claimers && item.claimers.length > 0 && (
        <Claimers itemId={item.id} claimers={item.claimers} />
      )}
    </li>
  )
}

// Read only: these are kept so the couple can still see what was given, and by whom.
function RemovedGifts({ items }: { items: AdminItem[] }) {
  return (
    <section className="mt-12">
      <h2 id="removed-gifts-heading" className="text-2xl">
        Removed gifts
      </h2>
      <p className="mt-2 text-ink-muted">
        No longer on the registry, but a household claimed them.
      </p>
      <ul
        aria-labelledby="removed-gifts-heading"
        className="mt-4 border-t border-line"
      >
        {items.map((item) => (
          <li key={item.id} className={ROW}>
            <h3 className="text-xl wrap-anywhere">{item.name}</h3>
            <p className="text-ink">
              {item.claimed} of {item.desired} claimed
            </p>
            {item.admin_marks.length > 0 && (
              <p className="text-ink-muted">
                {item.admin_marks.reduce((sum, m) => sum + m.quantity, 0)}{' '}
                marked by you
              </p>
            )}
            {item.claimers && item.claimers.length > 0 && (
              <Claimers itemId={item.id} claimers={item.claimers} />
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

// A change makes both lists stale: the admins' and the guests'. Mutations return this, so
// they stay pending until the fresh list has arrived.
function useRefreshRegistry() {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: REGISTRY_ADMIN_KEY }),
      queryClient.invalidateQueries({ queryKey: REGISTRY_ITEMS_KEY }),
    ])
}

export function RegistryAdminPage() {
  const registry = useQuery({
    queryKey: REGISTRY_ADMIN_KEY,
    queryFn: getAdminItems,
  })
  const refresh = useRefreshRegistry()
  const queryClient = useQueryClient()
  // Puts a saved item in the list at once, so it shows even if fetching the list fails.
  // The refetch that follows cancels any fetch already on its way, which keeps this write.
  function showSaved(saved: AdminItem) {
    queryClient.setQueryData<AdminRegistry>(
      REGISTRY_ADMIN_KEY,
      (list) =>
        list && {
          ...list,
          items: list.items.map((item) =>
            item.id === saved.id ? saved : item,
          ),
        },
    )
  }
  // Bumped after each add, which remounts the form empty.
  const [added, setAdded] = useState(0)
  // Two clicks in one tick both come before `isPending` renders, and would add two items.
  const adding = useRef(false)
  const create = useMutation({
    mutationFn: (input: ItemInput) =>
      createItem(
        input,
        queryClient.getQueryData<AdminRegistry>(REGISTRY_ADMIN_KEY)?.items,
      ),
    onSuccess: () => {
      setAdded((count) => count + 1)
      clearStale()
      // The form just remounted empty, ready for the next item.
      focusOn(`${ADD_FORM}-name`)
      return refresh()
    },
    onError: () => {
      // The list may hold what a lost answer didn't say. Not awaited: it can wait offline.
      void refresh()
      focusOn(`${ADD_FORM}-submit`)
    },
    onSettled: () => {
      adding.current = false
    },
  })
  // One item is edited at a time. This is the item as it was when its form opened: a save
  // sends what differs from it, so a refetch can't turn another admin's change into ours.
  const [editing, setEditing] = useState<AdminItem | null>(null)
  const reorder = useMutation({
    mutationFn: ({ ids }: Reorder) => saveOrder(ids),
    onSuccess: () => {
      clearStale()
      return refresh()
    },
    // Most likely the list changed elsewhere, so show what's there now.
    onError: refresh,
    // Back to the button used, or the item's other one if it reached an end.
    onSettled: (_, __, { id, step }) => {
      const [used, other] = step < 0 ? ['up', 'down'] : ['down', 'up']
      focusOn(`${used}-${id}`, `${other}-${id}`)
    },
  })
  const update = useMutation({
    mutationFn: ({
      id,
      changes,
    }: {
      id: number
      changes: Partial<ItemInput>
    }) => updateItem(id, changes),
    onSuccess: async (_, { id }) => {
      clearStale()
      await refresh()
      setEditing((current) => (current?.id === id ? null : current))
      focusOn(`edit-${id}`)
    },
    // A 404 means the list on screen is out of date. If it drops the row, there is no
    // Save button to go back to, so the heading takes the focus.
    onError: async (error, { id }) => {
      if (isGone(error)) await refresh()
      focusOn(`${editForm(id)}-submit`, HEADING)
    },
  })
  // The row and its buttons are gone, so the list's heading takes the focus.
  async function refreshAfterRemove() {
    await refresh()
    focusOn(HEADING)
  }
  const remove = useMutation({
    mutationFn: deleteItem,
    onSuccess: () => {
      clearStale()
      return refreshAfterRemove()
    },
    onError: async (error, id) => {
      if (isGone(error)) await refresh()
      focusOn(`confirm-${id}`, HEADING)
    },
  })
  const [step, setStep] = useState<Step | null>(null)
  // When the list on screen was fetched, as of the last failed mark.
  const [listAtFailure, setListAtFailure] = useState(0)
  // Two clicks in one tick both see the mutation idle, and would mark twice.
  const marking = useRef(false)
  const mark = useMutation({
    // Offline, fail at once rather than queue and send after the admin has moved on.
    networkMode: 'always',
    mutationFn: ({ id, quantity }: MarkRequest) =>
      markCovered(
        id,
        quantity,
        queryClient
          .getQueryData<AdminRegistry>(REGISTRY_ADMIN_KEY)
          ?.items.find((item) => item.id === id)?.admin_marks,
      ),
    onSuccess: async (saved, { id }) => {
      clearStale()
      showSaved(saved)
      await refresh()
      setStep((current) =>
        current?.id === id && current.step === 'mark' ? null : current,
      )
      // With nothing left there is no button, so the new mark is the place to be.
      focusOn(`mark-${id}`, `unmark-${saved.admin_marks.at(-1)?.id}`, HEADING)
    },
    onError: async (error, { id }) => {
      if (isUnauthorized(error)) return
      setListAtFailure(
        queryClient.getQueryState(REGISTRY_ADMIN_KEY)?.dataUpdatedAt ?? 0,
      )
      // Any failure may still have saved the mark, if only the answer was lost.
      await refresh()
      // With the step gone, the row's own button is the nearest thing.
      focusOn(`confirm-mark-${id}`, `cancel-mark-${id}`, `mark-${id}`, HEADING)
    },
    onSettled: () => {
      marking.current = false
    },
  })
  const unmarking = useRef(false)
  const unmark = useMutation({
    networkMode: 'always',
    mutationFn: ({ markId }: Unmark) => removeMark(markId),
    onSuccess: async (_, sent) => {
      clearStale()
      await refresh()
      focusAfterUnmark(sent)
    },
    onError: async (error, sent) => {
      if (isUnauthorized(error)) return
      await refresh()
      focusAfterUnmark(sent)
    },
    onSettled: () => {
      unmarking.current = false
    },
  })
  // The same button if it's still there, else what stands in for it in this row.
  function focusAfterUnmark({ itemId, markId, others }: Unmark) {
    focusOn(
      ...[markId, ...others].map((id) => `unmark-${id}`),
      `mark-${itemId}`,
      `cancel-mark-${itemId}`,
      HEADING,
    )
  }
  // A change that goes through makes an earlier failure old news.
  function clearStale() {
    if (reorder.isError) reorder.reset()
    if (isGone(update.error)) update.reset()
    if (isGone(remove.error)) remove.reset()
    if (isGone(mark.error)) mark.reset()
    if (unmark.isError) unmark.reset()
  }
  // Waits out the saves that disable the buttons it might go to.
  const focusOn = useFocusRequest(
    create.isPending ||
      reorder.isPending ||
      update.isPending ||
      remove.isPending ||
      mark.isPending ||
      unmark.isPending,
  )
  // A Cancel waits for nothing: a save elsewhere must not hold the focus, or take it later.
  const focusNow = useFocusRequest(false)
  // Any 401 counts, even behind an earlier failure that is still on screen.
  useLoginRedirect(
    [
      registry.error,
      create.error,
      update.error,
      remove.error,
      reorder.error,
      mark.error,
      unmark.error,
    ].find(isUnauthorized),
  )

  function edit(item: AdminItem | null) {
    update.reset()
    setEditing(item)
  }

  function closeEdit(id: number) {
    edit(null)
    focusNow(`edit-${id}`)
  }

  function save(opened: AdminItem, input: ItemInput) {
    const changes = changesTo(opened, input)
    if (Object.keys(changes).length === 0) closeEdit(opened.id)
    else update.mutate({ id: opened.id, changes })
  }
  // Opening or closing a question leaves the last one's failure behind. A mark on its way
  // is kept: resetting it would free the buttons while it may still save.
  function changeStep(next: Step | null) {
    if (!mark.isPending) mark.reset()
    setStep(next)
  }

  function ask(next: Step) {
    if (remove.isError && !isGone(remove.error)) remove.reset()
    changeStep(next)
  }

  function cancelStep(...focus: string[]) {
    changeStep(null)
    focusNow(...focus)
  }

  function sendMark(request: MarkRequest) {
    if (marking.current) return
    marking.current = true
    mark.mutate(request)
  }

  function sendUnmark(item: AdminItem, markId: number) {
    if (unmarking.current) return
    unmarking.current = true
    const others = item.admin_marks
      .map((other) => other.id)
      .filter((id) => id !== markId)
    unmark.mutate({ itemId: item.id, markId, others })
  }

  // While a mark is being saved, its step holds still: the refetched list arrives first,
  // and would call the gift covered by the very mark that is on its way.
  const leftFor = (item: AdminItem) => {
    if (mark.variables?.id !== item.id) return stillWanted(item)
    if (mark.isPending) return mark.variables.left
    // Until a newer list arrives, the refusal knows better: the refetch may have failed,
    // or be waiting for the network.
    const refused =
      registry.dataUpdatedAt === listAtFailure ? onlyLeft(mark.error) : null
    return Math.min(stillWanted(item), refused ?? Infinity)
  }

  const markFailed = (item: AdminItem) =>
    mark.isError && mark.variables.id === item.id
  // A refusal is told in the open step; anything else, or with the step gone, in the row.
  function markErrorFor(item: AdminItem) {
    if (!markFailed(item)) return null
    if (onlyLeft(mark.error) === null) {
      return mark.error instanceof MaybeSavedError
        ? mark.error.message
        : "Couldn't mark it covered. Try again."
    }
    if (step?.id === item.id && step.step === 'mark') return null
    const left = leftFor(item)
    return left > 0 ? `Only ${left} left` : 'This gift is already covered.'
  }

  const marksBusy = mark.isPending || unmark.isPending

  const items = registry.data?.items

  function move(index: number, step: -1 | 1) {
    const ids = (items ?? []).map((item) => item.id)
    const id = ids[index]
    ;[ids[index], ids[index + step]] = [ids[index + step], ids[index]]
    reorder.mutate({ ids, id, step })
  }
  // Once the refetched list drops a missing item, its form can't show the answer.
  const vanished = [
    { error: update.error, id: update.variables?.id },
    { error: remove.error, id: remove.variables },
    { error: mark.error, id: mark.variables?.id },
  ].some(
    ({ error, id }) => isGone(error) && items?.every((item) => item.id !== id),
  )

  return (
    <AdminLayout nav>
      <SectionHeading
        level={1}
        className="[&_h1]:text-[34px] md:[&_h1]:text-5xl"
      >
        Registry
      </SectionHeading>

      {vanished && (
        <ErrorNote role="alert" className="mt-6">
          That item is no longer on the registry.
        </ErrorNote>
      )}

      {reorder.isError && (
        <ErrorNote role="alert" className="mt-6">
          {(reorder.error instanceof ApiError && reorder.error.detail) ||
            "Couldn't save the new order. Try again."}
        </ErrorNote>
      )}

      {registry.data && !registry.data.revealed && (
        <Note className="mt-8 flex items-start gap-2">
          <Lock aria-hidden="true" className="mt-1 size-4 shrink-0" />
          <p>
            Who claimed what appears on {formatDate(registry.data.reveal_at)}.
            Until then, you only see how many are covered.
          </p>
        </Note>
      )}

      <section className="mt-8">
        {items && (
          <h2 data-focus={HEADING} tabIndex={-1} className="mb-4 text-2xl">
            Items
          </h2>
        )}
        {registry.isPending && <p className="text-ink-muted">Loading…</p>}
        {registry.isError && (
          <ErrorNote role="alert" className="mt-6">
            Couldn&apos;t load the registry. Try again.
          </ErrorNote>
        )}
        {items?.length === 0 && <p className="text-ink-muted">No items yet.</p>}
        {items && items.length > 0 && (
          <ul aria-label="Registry items" className="border-t border-line">
            {items.map((item, index) =>
              item.id === editing?.id ? (
                <li key={item.id} className={ROW}>
                  <h3
                    id={`edit-item-${item.id}`}
                    className="text-xl wrap-anywhere"
                  >
                    Edit {item.name}
                  </h3>
                  <div className="mt-4">
                    <AdminItemForm
                      labelledBy={`edit-item-${item.id}`}
                      focusId={editForm(item.id)}
                      initial={editing}
                      submitLabel="Save"
                      pending={update.isPending}
                      error={
                        update.variables?.id === item.id ? update.error : null
                      }
                      onSubmit={(input) => save(editing, input)}
                      onCancel={() => closeEdit(item.id)}
                    />
                  </div>
                </li>
              ) : (
                <ItemRow
                  key={item.id}
                  item={item}
                  first={index === 0}
                  last={index === items.length - 1}
                  moving={reorder.isPending}
                  onMove={(step) => move(index, step)}
                  onEdit={() => edit(item)}
                  saving={update.isPending}
                  confirming={step?.id === item.id && step.step === 'remove'}
                  markStep={
                    step?.id === item.id &&
                    step.step === 'mark' && (
                      <MarkStep
                        item={item}
                        left={leftFor(item)}
                        pending={mark.isPending}
                        disabled={marksBusy}
                        refused={
                          markFailed(item) && onlyLeft(mark.error) !== null
                        }
                        onMark={(quantity) =>
                          sendMark({
                            id: item.id,
                            quantity,
                            left: leftFor(item),
                          })
                        }
                        onCancel={() =>
                          cancelStep(`mark-${item.id}`, `edit-${item.id}`)
                        }
                        onControlGone={() => focusOn(`cancel-mark-${item.id}`)}
                      />
                    )
                  }
                  marksBusy={marksBusy}
                  markError={markErrorFor(item)}
                  // Only while the mark is still there: a lost answer may have removed
                  // it, and a 404 means it was already gone.
                  unmarkFailed={
                    unmark.isError &&
                    !isGone(unmark.error) &&
                    item.admin_marks.some(
                      (other) => other.id === unmark.variables.markId,
                    )
                  }
                  onUnmark={(markId) => sendUnmark(item, markId)}
                  onAskMark={() => ask({ id: item.id, step: 'mark' })}
                  onAskRemove={() => ask({ id: item.id, step: 'remove' })}
                  onRemove={() => remove.mutate(item.id)}
                  onCancelRemove={() => {
                    remove.reset()
                    cancelStep(`remove-${item.id}`)
                  }}
                  removing={remove.isPending}
                  removeFailed={remove.isError && remove.variables === item.id}
                />
              ),
            )}
          </ul>
        )}
      </section>

      {registry.data?.removed && registry.data.removed.length > 0 && (
        <RemovedGifts items={registry.data.removed} />
      )}

      <section className="mt-12">
        <h2 id="add-item-heading" className="text-2xl">
          Add an item
        </h2>
        <div className="mt-4">
          <AdminItemForm
            key={added}
            labelledBy="add-item-heading"
            focusId={ADD_FORM}
            submitLabel="Add item"
            pending={create.isPending}
            error={create.error}
            onSubmit={(input) => {
              if (adding.current) return
              adding.current = true
              create.mutate(input)
            }}
          />
        </div>
      </section>
    </AdminLayout>
  )
}
