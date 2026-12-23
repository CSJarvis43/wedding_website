import { ApiError } from './api'

// A save failed and reading back failed too, so it may or may not have happened.
export class MaybeSavedError extends Error {
  constructor() {
    super("We couldn't tell if that saved. Check before trying again.")
    this.name = 'MaybeSavedError'
  }
}

// Sends something that must not be sent twice. A failure that may only have lost the answer
// (no response, or a server error) is checked: `find` reads again and returns what was saved,
// if anything, so a save whose answer was lost isn't reported as a failure. One the server is
// still working on isn't seen yet, so this can't rule out a second copy. A 4xx is a refusal,
// so nothing was saved and there's nothing to check.
export async function sendAndCheck<T>(
  send: () => Promise<T>,
  find: () => Promise<T | undefined>,
): Promise<T> {
  try {
    return await send()
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) throw error
    let saved: T | undefined
    try {
      saved = await find()
    } catch {
      throw new MaybeSavedError()
    }
    if (saved === undefined) throw error
    return saved
  }
}
