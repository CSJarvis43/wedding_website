import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react'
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
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      saving.current &&
      nextLocation.pathname !== currentLocation.pathname &&
      // An expired session must always get there.
      nextLocation.pathname !== '/admin/login',
  )
  const leaveButton = useRef<HTMLButtonElement>(null)

  // Layout, so the form never shows as idle between the answer and what follows it.
  useLayoutEffect(() => {
    if (status === 'success') {
      if (blocker.state === 'blocked') blocker.proceed()
      else if (blocker.state === 'unblocked') onSaved()
    } else if (status === 'error' && blocker.state === 'blocked') {
      // The button that's about to go mustn't take the focus with it.
      const button = leaveButton.current
      if (button && document.activeElement === button) {
        button.form?.querySelector<HTMLElement>('[type="submit"]')?.focus()
      }
      blocker.reset()
    }
  }, [status, blocker, onSaved])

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
    leave: () => blocker.proceed?.(),
    leaveButton,
  }
}
