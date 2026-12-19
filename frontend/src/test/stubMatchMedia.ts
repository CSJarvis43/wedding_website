import { vi } from 'vitest'

type Listener = (event: MediaQueryListEvent) => void

// jsdom has no matchMedia. This stub answers each query from `matches`, and
// `set(query, value)` flips one and notifies its listeners, like a resize or a
// change to the reduced-motion setting would.
export function stubMatchMedia(matches: Record<string, boolean> = {}) {
  const state = { ...matches }
  const listeners = new Map<string, Set<Listener>>()

  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return state[query] ?? false
    },
    media: query,
    onchange: null,
    addEventListener: (_type: 'change', listener: Listener) => {
      if (!listeners.has(query)) listeners.set(query, new Set())
      listeners.get(query)!.add(listener)
    },
    removeEventListener: (_type: 'change', listener: Listener) => {
      listeners.get(query)?.delete(listener)
    },
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => true,
  }))

  return {
    set(query: string, value: boolean) {
      state[query] = value
      for (const listener of listeners.get(query) ?? []) {
        listener({ matches: value, media: query } as MediaQueryListEvent)
      }
    },
  }
}
