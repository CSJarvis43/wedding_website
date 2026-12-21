import { US_STATE_CODES } from './usStates'

// The same rules as the server's AddressIn (backend/src/wedding/addresses.py), so a mistake
// shows up before anything is sent. The server's answer is still the authority.

export const ADDRESS_FIELDS = [
  'line1',
  'line2',
  'city',
  'state',
  'zip',
] as const
export type AddressField = (typeof ADDRESS_FIELDS)[number]
export type AddressFields = Record<AddressField, string>
export type AddressErrors = Partial<Record<AddressField, string>>

const MAX_LINE_LENGTH = 100
const MAX_CITY_LENGTH = 60
const ZIP = /^[0-9]{5}(-[0-9]{4})?$/
// Control, format, private-use, surrogate and unassigned characters, plus the line and
// paragraph separators: invisible, or they would end up on a mailing label.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Zl}\p{Zp}]/u

const LABEL: Record<'line1' | 'line2' | 'city', string> = {
  line1: 'Street address',
  line2: 'Apartment, suite or unit',
  city: 'City',
}

function clean(value: string): string {
  return value.trim().normalize('NFC')
}

// Length in characters (code points), which is how the server counts.
function length(text: string): number {
  return [...text].length
}

function textError(
  field: 'line1' | 'line2' | 'city',
  text: string,
  limit: number,
  required: boolean,
): string | undefined {
  if (HIDDEN.test(text)) return `${LABEL[field]} has a character we can't use.`
  if (length(text) > limit) {
    return `${LABEL[field]} must be ${limit} characters or fewer.`
  }
  if (required && text === '') {
    return field === 'city' ? 'Enter your city.' : 'Enter your street address.'
  }
  return undefined
}

export function validateAddress(input: AddressFields): {
  address: AddressFields | null
  errors: AddressErrors
} {
  const address: AddressFields = {
    line1: clean(input.line1),
    line2: clean(input.line2),
    city: clean(input.city),
    state: clean(input.state).toUpperCase(),
    zip: clean(input.zip),
  }
  const errors: AddressErrors = {}

  const line1 = textError('line1', address.line1, MAX_LINE_LENGTH, true)
  if (line1) errors.line1 = line1
  const line2 = textError('line2', address.line2, MAX_LINE_LENGTH, false)
  if (line2) errors.line2 = line2
  const city = textError('city', address.city, MAX_CITY_LENGTH, true)
  if (city) errors.city = city
  if (!US_STATE_CODES.includes(address.state)) {
    errors.state = 'Choose your state.'
  }
  if (!ZIP.test(address.zip)) {
    errors.zip = 'Enter a ZIP like 80513 or 80513-1234.'
  }

  return { address: Object.keys(errors).length === 0 ? address : null, errors }
}
