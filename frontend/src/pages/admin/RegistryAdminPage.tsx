import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleAlert } from 'lucide-react'
import { useState } from 'react'

import { AdminItemForm } from '@/components/registry/AdminItemForm'
import { SectionHeading } from '@/components/layout/SectionHeading'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import {
  type AdminItem,
  changesTo,
  createItem,
  formatPrice,
  getAdminItems,
  type ItemInput,
  REGISTRY_ADMIN_KEY,
  REGISTRY_ITEMS_KEY,
  updateItem,
} from '@/lib/registry'
import { useLoginRedirect } from '@/lib/useLoginRedirect'

import { AdminLayout } from './AdminLayout'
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

const ROW = 'border-b border-line bg-surface px-4 py-3'

function ItemRow({ item, onEdit }: { item: AdminItem; onEdit: () => void }) {
  return (
    <li className={ROW}>
      <h2 className="text-2xl break-words">{item.name}</h2>
      {item.note && <p className="break-words text-ink-muted">{item.note}</p>}
      <p className="flex flex-wrap gap-x-4 text-ink">
        {item.price_cents !== null && (
          <span>{formatPrice(item.price_cents)}</span>
        )}
        <span>
          {item.claimed} of {item.desired} claimed
        </span>
      </p>
      <div className="mt-2 flex flex-wrap gap-3">
        <Button
          variant="secondary"
          size="sm"
          aria-label={`Edit ${item.name}`}
          onClick={onEdit}
        >
          Edit
        </Button>
      </div>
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
      return refresh()
    },
  })
  // One item is edited at a time.
  const [editingId, setEditingId] = useState<number | null>(null)
  const update = useMutation({
    mutationFn: ({
      id,
      changes,
    }: {
      id: number
      changes: Partial<ItemInput>
    }) => updateItem(id, changes),
    onSuccess: async (_, { id }) => {
      await refresh()
      setEditingId((current) => (current === id ? null : current))
    },
    // A 404 means the list on screen is out of date.
    onError: (error) => (isGone(error) ? refresh() : undefined),
  })
  useLoginRedirect(registry.error ?? create.error ?? update.error)

  function edit(id: number | null) {
    update.reset()
    setEditingId(id)
  }

  function save(item: AdminItem, input: ItemInput) {
    const changes = changesTo(item, input)
    if (Object.keys(changes).length === 0) edit(null)
    else update.mutate({ id: item.id, changes })
  }
  const logout = useLogout()
  const items = registry.data?.items
  // Once the refetched list drops a missing item, its form can't show the answer.
  const vanished =
    isGone(update.error) &&
    items?.every((item) => item.id !== update.variables?.id)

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

      <div className="mt-8">
        {registry.isPending && <p className="text-ink-muted">Loading…</p>}
        {registry.isError && (
          <ErrorMessage>
            Couldn&apos;t load the registry. Try again.
          </ErrorMessage>
        )}
        {items?.length === 0 && <p className="text-ink-muted">No items yet.</p>}
        {items && items.length > 0 && (
          <ul aria-label="Registry items" className="border-t border-line">
            {items.map((item) =>
              item.id === editingId ? (
                <li key={item.id} className={ROW}>
                  <h2 id={`edit-item-${item.id}`} className="text-2xl">
                    Edit {item.name}
                  </h2>
                  <div className="mt-4">
                    <AdminItemForm
                      labelledBy={`edit-item-${item.id}`}
                      initial={item}
                      submitLabel="Save"
                      pending={update.isPending}
                      error={
                        update.variables?.id === item.id ? update.error : null
                      }
                      onSubmit={(input) => save(item, input)}
                      onCancel={() => edit(null)}
                    />
                  </div>
                </li>
              ) : (
                <ItemRow
                  key={item.id}
                  item={item}
                  onEdit={() => edit(item.id)}
                />
              ),
            )}
          </ul>
        )}
      </div>

      <section className="mt-12">
        <h2 id="add-item-heading" className="text-2xl">
          Add an item
        </h2>
        <div className="mt-4">
          <AdminItemForm
            key={added}
            labelledBy="add-item-heading"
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
