import { sendAndCheck } from './lostAnswer'
import { ApiError, apiDelete, apiGet, apiPatch, apiPost, apiPut } from './api'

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

// A claim as its own household sees it.
export type Claim = {
  id: number
  item_id: number
  quantity: number
  created_at: string
  // Set when the gift was removed, since it's then not on the public list.
  removed_item_name?: string
}

export type MyClaims = {
  claims: Claim[]
  // An admin's browser gets no claims, so the couple can't see who claimed what.
  hidden_for_admin: boolean
}

// Under 'household', so signing out clears it.
export const HOUSEHOLD_CLAIMS_KEY = ['household', 'claims'] as const

export const CLAIMS_PATH = '/api/household/registry/claims'

export function fetchMyClaims(): Promise<MyClaims> {
  return apiGet<MyClaims>(CLAIMS_PATH)
}

export function claimItem(
  itemId: number,
  quantity: number,
  // The household the page shows, not who to claim for: that's the cookie's.
  householdId: number,
  // The household's claims before this one, to tell whether it saved.
  before: Claim[] | undefined,
): Promise<unknown> {
  return sendAndCheck<unknown>(
    () =>
      apiPost(CLAIMS_PATH, {
        item_id: itemId,
        quantity,
        household_id: householdId,
      }),
    async () => {
      const { claims } = await fetchMyClaims()
      // Asked after the claims: another household's link may have taken over since the
      // claim was sent, and then these aren't this household's claims.
      const me = await apiGet<{ id: number }>('/api/household/me')
      if (!before || me.id !== householdId) {
        throw new Error('nothing to compare with')
      }
      return claims.find(
        (claim) =>
          claim.item_id === itemId &&
          claim.quantity === quantity &&
          !before.some((old) => old.id === claim.id),
      )
    },
  )
}

export function undoClaim(claimId: number, householdId: number): Promise<void> {
  return apiDelete(`${CLAIMS_PATH}/${claimId}?household_id=${householdId}`)
}

// The number in a 409's "Only N left", or null for anything else.
export function onlyLeft(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  const found = /^Only (\d+) left$/.exec(error.detail ?? '')
  return found ? Number(found[1]) : null
}

// Only http(s) links are ever rendered.
export function isWebLink(url: string): boolean {
  return /^https?:\/\//.test(url)
}

const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
})

export function formatPrice(cents: number): string {
  return dollars.format(cents / 100)
}

// Colorado, where the wedding is, so a date reads the same from any browser.
const longDate = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'long',
  timeZone: 'America/Denver',
})

export function formatDate(iso: string): string {
  return longDate.format(new Date(iso))
}

// Admin management. Admins see the real claimed count, which can exceed `desired`.

// One household's claim.
export type Claimer = {
  claim_id: number
  household_id: number
  display_name: string
  quantity: number
  created_at: string
}

export type AdminItem = RegistryItem & {
  position: number
  over_claimed: boolean
  admin_marks: { id: number; quantity: number; created_at: string }[]
  // Left out until the reveal date.
  claimers?: Claimer[]
}

export type AdminRegistry = {
  revealed: boolean
  reveal_at: string
  items: AdminItem[]
  // Removed gifts that a household claimed.
  removed?: AdminItem[]
}

// What the admin API accepts when creating an item. A PATCH takes any subset.
export type ItemInput = Pick<
  RegistryItem,
  'name' | 'note' | 'price_cents' | 'store_url' | 'image_url' | 'desired'
>

// Under 'admin', so logging out clears it.
export const REGISTRY_ADMIN_KEY = ['admin', 'registry'] as const

const ADMIN_PATH = '/api/admin/registry'

export function getAdminItems(): Promise<AdminRegistry> {
  return apiGet<AdminRegistry>(`${ADMIN_PATH}/items`)
}

export function createItem(
  input: ItemInput,
  // The items on the list before this one, to tell whether it saved.
  before: AdminItem[] | undefined,
): Promise<AdminItem> {
  return sendAndCheck(
    () => apiPost<AdminItem>(`${ADMIN_PATH}/items`, input),
    async () => {
      const { items } = await getAdminItems()
      if (!before) throw new Error('nothing to compare with')
      return items.find(
        (item) =>
          item.name === input.name &&
          item.store_url === input.store_url &&
          !before.some((old) => old.id === item.id),
      )
    },
  )
}

export function updateItem(
  id: number,
  changes: Partial<ItemInput>,
): Promise<AdminItem> {
  return apiPatch<AdminItem>(`${ADMIN_PATH}/items/${id}`, changes)
}

export function deleteItem(id: number): Promise<void> {
  return apiDelete(`${ADMIN_PATH}/items/${id}`)
}

// An admin's mark: a claim with no household.
export function markCovered(
  id: number,
  quantity: number,
  // The item's marks before this one, to tell whether it saved.
  before: AdminItem['admin_marks'] | undefined,
): Promise<AdminItem> {
  return sendAndCheck(
    () => apiPost<AdminItem>(`${ADMIN_PATH}/items/${id}/marks`, { quantity }),
    async () => {
      const { items } = await getAdminItems()
      if (!before) throw new Error('nothing to compare with')
      const item = items.find((other) => other.id === id)
      const added = item?.admin_marks.some(
        (mark) =>
          mark.quantity === quantity &&
          !before.some((old) => old.id === mark.id),
      )
      return added ? item : undefined
    },
  )
}

export function removeMark(markId: number): Promise<void> {
  return apiDelete(`${ADMIN_PATH}/marks/${markId}`)
}

export function saveOrder(ids: number[]): Promise<void> {
  return apiPut(`${ADMIN_PATH}/order`, { ids })
}

// The fields of `input` that differ from the item, for a PATCH.
export function changesTo(
  item: ItemInput,
  input: ItemInput,
): Partial<ItemInput> {
  return Object.fromEntries(
    Object.entries(input).filter(
      ([field, value]) => value !== item[field as keyof ItemInput],
    ),
  )
}

// The API's limits (backend registry_api.py).
export const MAX_DESIRED = 1000
// As the server limits them. Checked, not set as `maxLength`, which cuts a paste silently.
const MAX_NAME = 200
const MAX_NOTE = 1000
const MAX_LINK = 2000
const MAX_PRICE_CENTS = 2_147_483_647

// A typed dollar amount as whole cents. Null means no price, undefined means unreadable.
export function dollarsToCents(text: string): number | null | undefined {
  const value = text.trim()
  if (value === '') return null
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(value)) return undefined
  const cents = Math.round(Number(value.replaceAll(',', '')) * 100)
  return cents <= MAX_PRICE_CENTS ? cents : undefined
}

export function centsToDollars(cents: number | null): string {
  return cents === null ? '' : (cents / 100).toFixed(2)
}

// The item form's fields, as typed.
export type ItemFields = {
  name: string
  note: string
  price: string
  store_url: string
  image_url: string
  desired: string
}

export type ItemErrors = Partial<Record<keyof ItemFields, string>>

const WEB_LINK = /^https?:\/\/\S+$/

export function validateItem(fields: ItemFields): ItemErrors {
  const errors: ItemErrors = {}
  const name = fields.name.trim()
  if (!name) errors.name = 'Enter a name.'
  else if (name.length > MAX_NAME) {
    errors.name = 'Use 200 characters or fewer.'
  }
  if (fields.note.trim().length > MAX_NOTE) {
    errors.note = 'Use 1,000 characters or fewer.'
  }
  if (dollarsToCents(fields.price) === undefined) {
    errors.price = 'Enter a price in dollars, such as 350.00.'
  }
  if (!WEB_LINK.test(fields.store_url.trim())) {
    errors.store_url = 'Enter a link starting with http:// or https://.'
  }
  const image = fields.image_url.trim()
  if (image && !WEB_LINK.test(image)) {
    errors.image_url = 'Use a link starting with http:// or https://.'
  }
  for (const key of ['store_url', 'image_url'] as const) {
    if (fields[key].trim().length > MAX_LINK) {
      errors[key] = 'Use a link of 2,000 characters or fewer.'
    }
  }
  const desired = fields.desired.trim()
  if (
    !/^\d+$/.test(desired) ||
    Number(desired) < 1 ||
    Number(desired) > MAX_DESIRED
  ) {
    errors.desired = `Enter a whole number from 1 to ${MAX_DESIRED}.`
  }
  return errors
}
