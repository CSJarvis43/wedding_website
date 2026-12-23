import type { Claim, RegistryItem } from '@/lib/registry'

import { stubFetch } from './stubFetch'

// A small stand-in for the registry's API as one browser sees it, for tests of the claim and
// undo dialogs. It remembers each household's claims, so a refetch after one shows the result,
// and refuses them when nobody is signed in. A test changes `state` to choose what happens
// next. Fake data only.

export const DOE = 'The Doe Family'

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
  const claimsOf = new Map([[DOE, claims]])
  const state = {
    items,
    // Who the browser is signed in as. Null is signed out.
    household: DOE as string | null,
    // Who a name lookup signs it in as.
    lookupAs: DOE,
    // The Doe Family's claims, whoever is signed in.
    get claims() {
      return claimsOf.get(DOE) ?? []
    },
    set claims(value: Claim[]) {
      claimsOf.set(DOE, value)
    },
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

  // The signed-in household's claims.
  const own = () => claimsOf.get(state.household!) ?? []

  const post = (body: { item_id: number; quantity: number }) => {
    const claim = fakeClaim(nextClaimId++, body.item_id, body.quantity)
    claimsOf.set(state.household!, [...own(), claim])
    change(body.item_id, body.quantity)
    return Response.json({ claim }, { status: 201 })
  }

  const remove = (id: number) => {
    const claim = own().find((c) => c.id === id)
    if (!claim) return answer(404, 'Claim not found')
    claimsOf.set(
      state.household!,
      own().filter((c) => c.id !== id),
    )
    change(claim.item_id, -claim.quantity)
    return new Response(null, { status: 204 })
  }

  // Every claims route needs the link cookie.
  const signedIn = (reply: () => Response) =>
    state.household === null ? answer(401) : reply()

  // Signs the browser in, as the link cookie would.
  const signIn = () => {
    state.household = state.lookupAs
    // And ends any stand-in answer from /me.
    state.me = null
    return new Response(null, { status: 204 })
  }

  const signOut = () => {
    state.household = null
    return new Response(null, { status: 204 })
  }

  const ids = [...claims.map((c) => c.id), ...claimIds]
  const fetchMock = stubFetch({
    '/api/household/me': () =>
      state.me?.() ??
      signedIn(() =>
        Response.json({
          id: state.household === DOE ? 1 : 2,
          display_name: state.household,
          has_address: false,
        }),
      ),
    '/api/household/lookup': () => state.lookup?.() ?? signIn(),
    '/api/household/signout': () => state.signout?.() ?? signOut(),
    '/api/registry/items?offset=0&limit=10': () =>
      Response.json({ items: state.items, next_offset: null }),
    '/api/household/registry/claims': (init) => {
      if (init?.method === 'POST') {
        return (
          state.post?.() ?? signedIn(() => post(JSON.parse(String(init.body))))
        )
      }
      return signedIn(() =>
        Response.json({
          claims: state.hidden ? [] : own(),
          hidden_for_admin: state.hidden,
        }),
      )
    },
    ...Object.fromEntries(
      ids.flatMap((id) =>
        [1, 2].map((household) => [
          `/api/household/registry/claims/${id}?household_id=${household}`,
          () => state.remove?.() ?? signedIn(() => remove(id)),
        ]),
      ),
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
