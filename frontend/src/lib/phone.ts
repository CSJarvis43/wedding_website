// The backend stores phones as E.164 (D23). A +1 number reads as "(202) 555-0100"; anything
// else, including a value that isn't E.164 at all, is shown as it is.
const US_NUMBER = /^\+1(\d{3})(\d{3})(\d{4})$/

export function formatPhone(stored: string): string {
  const match = US_NUMBER.exec(stored)
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : stored
}
