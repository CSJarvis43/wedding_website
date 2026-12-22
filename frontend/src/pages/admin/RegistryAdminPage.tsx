import { useQuery } from '@tanstack/react-query'
import { CircleAlert } from 'lucide-react'

import { SectionHeading } from '@/components/layout/SectionHeading'
import { Button } from '@/components/ui/button'
import {
  type AdminItem,
  formatPrice,
  getAdminItems,
  REGISTRY_ADMIN_KEY,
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

function ItemRow({ item }: { item: AdminItem }) {
  return (
    <li className="border-b border-line bg-surface px-4 py-3">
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
    </li>
  )
}

export function RegistryAdminPage() {
  const registry = useQuery({
    queryKey: REGISTRY_ADMIN_KEY,
    queryFn: getAdminItems,
  })
  useLoginRedirect(registry.error)
  const logout = useLogout()
  const items = registry.data?.items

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
            {items.map((item) => (
              <ItemRow key={item.id} item={item} />
            ))}
          </ul>
        )}
      </div>
    </AdminLayout>
  )
}
