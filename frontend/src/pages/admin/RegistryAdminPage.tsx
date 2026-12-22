import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronUp, CircleAlert, Lock } from 'lucide-react'
import { useState } from 'react'

import { AdminItemForm } from '@/components/registry/AdminItemForm'
import { Claimers } from '@/components/registry/AdminItemRow'
import { SectionHeading } from '@/components/layout/SectionHeading'
import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { Note } from '@/components/ui/note'
import { ApiError } from '@/lib/api'
import {
  type AdminItem,
  changesTo,
  createItem,
  deleteItem,
  formatDate,
  formatPrice,
  getAdminItems,
  type ItemInput,
  REGISTRY_ADMIN_KEY,
  REGISTRY_ITEMS_KEY,
  saveOrder,
  updateItem,
} from '@/lib/registry'
import { useLoginRedirect } from '@/lib/useLoginRedirect'

import { AdminLayout } from './AdminLayout'
import { useFocusRequest } from './useFocusRequest'
import { useLogout } from './useLogout'

function ErrorMessage({ children }: { children: string }) {
  return (
    <p
      role="alert"
      className="mt-6 flex items-center gap-2 border-l-2 border-fig pl-3 text-ink"
    >
      <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
      {children}
    </p>
  )
}

const isGone = (error: unknown) =>
  error instanceof ApiError && error.status === 404

// Which item a reorder moved, and which way, for giving the focus back.
type Reorder = { ids: number[]; id: number; step: -1 | 1 }

const HEADING = 'items-heading'
const ADD_FORM = 'add'
const editForm = (id: number) => `edit-form-${id}`

const ROW = 'border-b border-line bg-surface px-4 py-3'

function ItemRow({
  item,
  first,
  last,
  moving,
  onMove,
  onEdit,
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
  onRemove: () => void
  onCancelRemove: () => void
  removing: boolean
  removeFailed: boolean
  // Another item's edit is being saved.
  saving: boolean
}) {
  const [confirming, setConfirming] = useState(false)
  const questionId = `remove-question-${item.id}`

  return (
    <li className={ROW}>
      <h3 className="text-2xl break-words">{item.name}</h3>
      {item.note && <p className="break-words text-ink-muted">{item.note}</p>}
      <p className="flex flex-wrap gap-x-4 text-ink">
        {item.price_cents !== null && (
          <span>{formatPrice(item.price_cents)}</span>
        )}
        <span>
          {item.claimed} of {item.desired} claimed
        </span>
      </p>
      {item.over_claimed && (
        <ErrorNote className="mt-2">
          {item.claimed - item.desired} more claimed than you asked for
        </ErrorNote>
      )}
      {confirming ? (
        // Keyed, so React doesn't reuse an action button as Cancel (no autoFocus then).
        <div key="confirm" className="mt-2 flex flex-wrap items-center gap-3">
          <p id={questionId} className="min-w-0 wrap-anywhere text-ink">
            Remove {item.name}?
          </p>
          <Button
            size="sm"
            data-focus={`confirm-${item.id}`}
            aria-describedby={questionId}
            disabled={removing}
            onClick={onRemove}
          >
            Confirm
          </Button>
          <Button
            variant="secondary"
            size="sm"
            // The Remove button is gone, so put the focus on the safe choice.
            autoFocus
            aria-describedby={questionId}
            // The request can't be recalled, so don't offer to.
            disabled={removing}
            onClick={() => {
              setConfirming(false)
              onCancelRemove()
            }}
          >
            Cancel
          </Button>
        </div>
      ) : (
        <div key="actions" className="mt-2 flex flex-wrap gap-3">
          <Button
            variant="secondary"
            size="icon"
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
            aria-label={`Move ${item.name} down`}
            data-focus={`down-${item.id}`}
            disabled={last || moving}
            onClick={() => onMove(1)}
          >
            <ChevronDown aria-hidden="true" />
          </Button>
          <Button
            variant="secondary"
            size="sm"
            aria-label={`Edit ${item.name}`}
            data-focus={`edit-${item.id}`}
            disabled={saving}
            onClick={onEdit}
          >
            Edit
          </Button>
          <Button
            variant="secondary"
            size="sm"
            aria-label={`Remove ${item.name}`}
            data-focus={`remove-${item.id}`}
            onClick={() => setConfirming(true)}
          >
            Remove
          </Button>
        </div>
      )}
      {removeFailed && (
        <ErrorMessage>Couldn&apos;t remove the item. Try again.</ErrorMessage>
      )}
      {item.claimers && item.claimers.length > 0 && (
        <Claimers itemId={item.id} claimers={item.claimers} />
      )}
    </li>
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
  // Bumped after each add, which remounts the form empty.
  const [added, setAdded] = useState(0)
  const create = useMutation({
    mutationFn: createItem,
    onSuccess: () => {
      setAdded((count) => count + 1)
      clearStale()
      // The form just remounted empty, ready for the next item.
      focusOn(`${ADD_FORM}-name`)
      return refresh()
    },
    onError: () => focusOn(`${ADD_FORM}-submit`),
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
  // A change that goes through makes an earlier failure old news.
  function clearStale() {
    if (reorder.isError) reorder.reset()
    if (isGone(update.error)) update.reset()
    if (isGone(remove.error)) remove.reset()
  }
  // Waits out the saves that disable the buttons it might go to.
  const focusOn = useFocusRequest(
    create.isPending ||
      reorder.isPending ||
      update.isPending ||
      remove.isPending,
  )
  // Any 401 counts, even behind an earlier failure that is still on screen.
  useLoginRedirect(
    [
      registry.error,
      create.error,
      update.error,
      remove.error,
      reorder.error,
    ].find((error) => error instanceof ApiError && error.status === 401),
  )

  function edit(item: AdminItem | null) {
    update.reset()
    setEditing(item)
  }

  function closeEdit(id: number) {
    edit(null)
    focusOn(`edit-${id}`)
  }

  function save(opened: AdminItem, input: ItemInput) {
    const changes = changesTo(opened, input)
    if (Object.keys(changes).length === 0) closeEdit(opened.id)
    else update.mutate({ id: opened.id, changes })
  }
  const logout = useLogout()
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
  ].some(
    ({ error, id }) => isGone(error) && items?.every((item) => item.id !== id),
  )

  return (
    <AdminLayout
      nav
      actions={
        <Button
          variant="secondary"
          size="sm"
          className="min-h-11"
          disabled={logout.isPending}
          onClick={() => logout.mutate()}
        >
          Log out
        </Button>
      }
    >
      <SectionHeading
        level={1}
        className="[&_h1]:text-[34px] md:[&_h1]:text-5xl"
      >
        Registry
      </SectionHeading>

      {logout.isError && (
        <ErrorMessage>Couldn&apos;t log out. Try again.</ErrorMessage>
      )}

      {vanished && (
        <ErrorMessage>That item is no longer on the registry.</ErrorMessage>
      )}

      {reorder.isError && (
        <ErrorMessage>
          {(reorder.error instanceof ApiError && reorder.error.detail) ||
            "Couldn't save the new order. Try again."}
        </ErrorMessage>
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
          <ErrorMessage>
            Couldn&apos;t load the registry. Try again.
          </ErrorMessage>
        )}
        {items?.length === 0 && <p className="text-ink-muted">No items yet.</p>}
        {items && items.length > 0 && (
          <ul aria-label="Registry items" className="border-t border-line">
            {items.map((item, index) =>
              item.id === editing?.id ? (
                <li key={item.id} className={ROW}>
                  <h3
                    id={`edit-item-${item.id}`}
                    className="text-2xl wrap-anywhere"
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
                  onRemove={() => remove.mutate(item.id)}
                  onCancelRemove={() => {
                    remove.reset()
                    focusOn(`remove-${item.id}`)
                  }}
                  removing={remove.isPending}
                  removeFailed={remove.isError && remove.variables === item.id}
                />
              ),
            )}
          </ul>
        )}
      </section>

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
            onSubmit={(input) => create.mutate(input)}
          />
        </div>
      </section>
    </AdminLayout>
  )
}
