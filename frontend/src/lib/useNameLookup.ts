import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { isUnauthorized, resetHousehold } from './household'
import {
  HOUSEHOLD_ME_KEY,
  useSignedOut,
  type useHousehold,
} from './useHousehold'

// When to ask a guest's name (NameLookupForm), and what happens once it's found.
export function useNameLookup({
  me,
  refused,
  onSignedIn,
}: {
  me: ReturnType<typeof useHousehold>
  // A request was just refused because the sign-in has ended.
  refused: boolean
  // A name was found and /me asked again. Drop the refusal here, or the name is asked again.
  onSignedIn: () => void
}) {
  const queryClient = useQueryClient()
  const signedOut = useSignedOut(me)

  // Once shown, the name lookup stays until /me says who this is: a refetch, or one that fails
  // some other way, must not take away what has been typed.
  const needed = refused || signedOut
  const [lookingUp, setLookingUp] = useState(false)
  if (needed && !lookingUp) setLookingUp(true)
  if (!needed && lookingUp && me.isSuccess) setLookingUp(false)
  // The name was accepted, but the browser didn't keep the cookie.
  const [blocked, setBlocked] = useState(false)
  // Signed in after all, so a later sign-out asks for the name again.
  if (blocked && me.isSuccess) setBlocked(false)

  const onRecognized = async () => {
    // Waits for /me to be asked again.
    await resetHousehold(queryClient)
    onSignedIn()
    setLookingUp(false)
    setBlocked(
      isUnauthorized(queryClient.getQueryState(HOUSEHOLD_ME_KEY)?.error),
    )
  }

  return { asking: needed || lookingUp, blocked, onRecognized }
}

export const BLOCKED_MESSAGE =
  "We couldn't sign you in on this browser. Please open your personal link."
