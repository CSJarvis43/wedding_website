import { apiGet } from './api'

// An item as guests see it. It never says who claimed anything.
export type RegistryItem = {
  id: number
  name: string
  note: string | null
  price_cents: number | null
  store_url: string
  image_url: string | null
  desired: number
  claimed: number
}

export type RegistryPage = {
  items: RegistryItem[]
  // Where the next page starts, or null on the last page.
  next_offset: number | null
}

export const REGISTRY_PAGE_SIZE = 10

// The public list's query key. Deliberately not under 'household': it holds nothing
// per-household, so signing out must not clear it. After a claim or undo, invalidate this key
// so the counts refresh (it refetches every loaded page).
export const REGISTRY_ITEMS_KEY = ['registry', 'items'] as const

export function fetchRegistryPage(offset: number): Promise<RegistryPage> {
  return apiGet<RegistryPage>(
    `/api/registry/items?offset=${offset}&limit=${REGISTRY_PAGE_SIZE}`,
  )
}

const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
})

export function formatPrice(cents: number): string {
  return dollars.format(cents / 100)
}
