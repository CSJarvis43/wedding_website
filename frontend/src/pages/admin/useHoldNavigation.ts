import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react'
import { useBlocker } from 'react-router'

// Keeps the admin on the page while a save is out, so that a failure isn't missed. A held
// navigation goes ahead once the save works, and is dropped if it fails. Typed but unsaved
// edits don't hold anything. Needs a data router, and only one of these at a time.
export function useHoldNavigation(
  // Set from the submit until the answer. A ref, so it's current whenever a navigation asks.
  saving: RefObject<boolean>,
  status: 'idle' | 'pending' | 'success' | 'error',
  // The save worked and nobody is waiting to leave.
  onSaved: () => void,
) {
  // True from the router being told to hold until the hold is released. The router publishes
  // `blocker` in a transition, so a redraw for the save can see an old one: this says whether
  // there's a hold still to release, or one already released.
  const holding = useRef(false)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    // A navigation that isn't held also cancels an earlier hold.
    holding.current =
      saving.current &&
      nextLocation.pathname !== currentLocation.pathname &&
      // An expired session must always get there.
      nextLocation.pathname !== '/admin/login'
    return holding.current
  })
  const leaveButton = useRef<HTMLButtonElement>(null)

  // Once only: the router throws if a hold is released twice.
  const release = useCallback(
    (action: 'proceed' | 'reset') => {
      if (!holding.current || blocker.state !== 'blocked') return
      holding.current = false
      blocker[action]()
    },
    [blocker],
  )

  // Layout, so the form never shows as idle between the answer and what follows it.
  useLayoutEffect(() => {
    if (status === 'success') {
      // With a hold the blocker doesn't show yet, this runs again when it does.
      if (holding.current) release('proceed')
      else if (blocker.state === 'unblocked') onSaved()
    } else if (status === 'error') {
      // The button that's about to go mustn't take the focus with it.
      const button = leaveButton.current
      if (button && document.activeElement === button) {
        button.form?.querySelector<HTMLElement>('[type="submit"]')?.focus()
      }
      release('reset')
    }
  }, [status, blocker, release, onSaved])

  // A click held near the top of the page must not look like it did nothing.
  useLayoutEffect(() => {
    if (blocker.state !== 'blocked') return
    leaveButton.current?.parentElement?.scrollIntoView({
      block: 'nearest',
      behavior: 'instant',
    })
  }, [blocker])

  // The browser's own prompt, for closing or reloading the tab.
  useEffect(() => {
    if (status !== 'pending') return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [status])

  return {
    // Until the hold is let go, so the note's button is still there to take the focus from.
    held: blocker.state === 'blocked',
    leave: () => release('proceed'),
    leaveButton,
  }
}
