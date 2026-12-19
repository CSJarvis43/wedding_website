import { useCallback, useSyncExternalStore } from 'react'

// Whether a CSS media query matches, kept in sync as it changes (a resize, or
// the user turning on reduced motion). Deciding in JS, not only in CSS, lets a
// component skip rendering what a screen doesn't need.
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    [query],
  )

  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  )
}
