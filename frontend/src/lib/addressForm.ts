import {
  ADDRESS_FIELDS,
  type AddressErrors,
  type AddressField,
  type AddressFields,
} from './addressRules'
import { ApiError } from './api'

// What the guest and admin address forms share. The rules are in addressRules.ts.

export const EMPTY: AddressFields = {
  line1: '',
  line2: '',
  city: '',
  state: '',
  zip: '',
}

export const INPUT_ID: Record<AddressField, string> = {
  line1: 'address-line1',
  line2: 'address-line2',
  city: 'address-city',
  state: 'address-state',
  zip: 'address-zip',
}

// What to say when the server rejects a field the browser's own checks let through.
const SERVER_MESSAGE: Record<AddressField, string> = {
  line1: 'Check your street address.',
  line2: 'Check your apartment, suite or unit.',
  city: 'Check your city.',
  state: 'Choose your state.',
  zip: 'Enter a ZIP like 80513 or 80513-1234.',
}

function isField(name: string): name is AddressField {
  return (ADDRESS_FIELDS as readonly string[]).includes(name)
}

// The errors to show under the fields a 422 named. Empty for any other failure.
export function serverFieldErrors(error: unknown): AddressErrors {
  const errors: AddressErrors = {}
  if (error instanceof ApiError && error.status === 422) {
    for (const { field } of error.fieldErrors) {
      if (isField(field)) errors[field] = SERVER_MESSAGE[field]
    }
  }
  return errors
}

export function focusFirstInvalid(errors: AddressErrors) {
  const first = ADDRESS_FIELDS.find((field) => errors[field])
  if (first) document.getElementById(INPUT_ID[first])?.focus()
}
