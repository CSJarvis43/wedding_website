import type { Claim, RegistryItem } from '@/lib/registry'

import { stubFetch } from './stubFetch'

// A small stand-in for the registry's API as one signed-in household sees it, for tests of the
// claim and undo dialogs. It remembers claims, so a refetch after one shows the result. A test
// changes `state` to choose what happens next. Fake data only.

export function fakeItem(
  id: number,
  overrides: Partial<RegistryItem> = {},
): RegistryItem {
  return {
    id,
    name: `Gift ${id}`,
    note: null,
    price_cents: null,
    store_url: 'https://store.example.com/gift',
    image_url: null,
    desired: 1,
    claimed: 0,
    ...overrides,
  }
}

export function fakeClaim(id: number, itemId: number, quantity: number): Claim {
  return {
    id,
    item_id: itemId,
    quantity,
    created_at: '2027-01-01T00:00:00Z',
  }
}

export const answer = (status: number, detail = 'nope') =>
  Response.json({ detail }, { status })

type Reply = () => Response | Promise<Response>

export function fakeRegistry({
  items = [fakeItem(1)],
  claims = [] as Claim[],
  claimIds = [] as number[],
} = {}) {
  const state = {
    items,
    claims,
    hidden: false,
    // Set any of these to answer in the fake's place.
    me: null as Reply | null,
    post: null as Reply | null,
    remove: null as Reply | null,
    lookup: null as Reply | null,
    signout: null as Reply | null,
  }
  let nextClaimId = 100

  const change = (itemId: number, by: number) => {
    state.items = state.items.map((item) =>
      item.id === itemId ? { ...item, claimed: item.claimed + by } : item,
    )
  }

  const post = (body: { item_id: number; quantity: number }) => {
    const claim = fakeClaim(nextClaimId++, body.item_id, body.quantity)
    state.claims = [...state.claims, claim]
    change(body.item_id, body.quantity)
    return Response.json({ claim }, { status: 201 })
  }

  const remove = (id: number) => {
    const claim = state.claims.find((c) => c.id === id)
    if (!claim) return answer(404, 'Claim not found')
    state.claims = state.claims.filter((c) => c.id !== id)
    change(claim.item_id, -claim.quantity)
    return new Response(null, { status: 204 })
  }

  // Signs the browser in, as the link cookie would.
  const signIn = () => {
    state.me = null
    return new Response(null, { status: 204 })
  }

  const signOut = () => {
    state.me = () => answer(401)
    return new Response(null, { status: 204 })
  }

  const ids = [...claims.map((c) => c.id), ...claimIds]
  const fetchMock = stubFetch({
    '/api/household/me': () =>
      state.me?.() ??
      Response.json({ display_name: 'The Doe Family', has_address: false }),
    '/api/household/lookup': () => state.lookup?.() ?? signIn(),
    '/api/household/signout': () => state.signout?.() ?? signOut(),
    '/api/registry/items?offset=0&limit=10': () =>
      Response.json({ items: state.items, next_offset: null }),
    '/api/household/registry/claims': (init) => {
      if (init?.method === 'POST') {
        return state.post?.() ?? post(JSON.parse(String(init.body)))
      }
      return Response.json({
        claims: state.hidden ? [] : state.claims,
        hidden_for_admin: state.hidden,
      })
    },
    ...Object.fromEntries(
      ids.map((id) => [
        `/api/household/registry/claims/${id}`,
        () => state.remove?.() ?? remove(id),
      ]),
    ),
  })

  // The requests that changed something, as [method, url, body].
  const sent = () =>
    fetchMock.mock.calls
      .filter(([, init]) => init?.method && init.method !== 'GET')
      .map(([url, init]) => [
        init!.method,
        url,
        init!.body === undefined ? undefined : JSON.parse(String(init!.body)),
      ])

  // How often a URL was read.
  const reads = (part: string) =>
    fetchMock.mock.calls.filter(
      ([url, init]) =>
        url.includes(part) && (!init?.method || init.method === 'GET'),
    ).length

  return { state, sent, reads, fetchMock }
}

// A response a test releases by hand.
export function held() {
  let release: (response: Response) => void = () => {}
  const promise = new Promise<Response>((resolve) => (release = resolve))
  return { reply: () => promise, release }
}
