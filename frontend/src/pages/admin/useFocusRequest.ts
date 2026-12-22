import { useEffect, useReducer, useRef } from 'react'

// Puts keyboard focus back after the control that had it was disabled or replaced.
// Elements are named by `data-focus`. A request waits while `busy`, then goes to the first
// named element that can take focus.
export function useFocusRequest(busy: boolean) {
  const wanted = useRef<string[] | null>(null)
  // A request made outside a state change still needs a render to be seen.
  const [, render] = useReducer((count: number) => count + 1, 0)

  useEffect(() => {
    if (busy || !wanted.current) return
    const target = wanted.current
      .map((name) =>
        document.querySelector<HTMLButtonElement>(`[data-focus="${name}"]`),
      )
      .find((element) => element && !element.disabled)
    wanted.current = null
    target?.focus()
  })

  return (...names: string[]) => {
    wanted.current = names
    render()
  }
}
