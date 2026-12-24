import { formatPhone } from './phone'

// How the audit log's tables, actions and values read on a household's History panel. The
// shapes are those of GET /api/admin/households/{id}/history (backend/src/wedding/audit_api.py).

export type HistoryChange = {
  field: string
  before: unknown
  after: unknown
  // A secret: the field is listed as changed, and its values are never sent.
  hidden: boolean
}

export type HistoryEntry = {
  id: number
  occurred_at: string
  table: string
  action: 'insert' | 'update' | 'delete'
  actor: 'admin' | 'household' | 'system'
  // Who or what the row is about. Null for the household itself.
  subject: string | null
  changes: HistoryChange[]
}

export type HistoryAnswer = {
  entries: HistoryEntry[]
  next_before: number | null
  claims_hidden_until: string | null
}

export const TABLE_LABELS: Record<string, string> = {
  household: 'Household',
  guest: 'Guest',
  rsvp_response: 'RSVP answer',
  event_invitee: 'Event invite',
  photo: 'Photo',
  registry_claim: 'Gift claim',
}

export const ACTION_LABELS: Record<string, string> = {
  insert: 'Added',
  update: 'Changed',
  delete: 'Deleted',
}

export const ACTOR_LABELS: Record<string, string> = {
  admin: 'Admin',
  household: 'Household',
  system: 'System',
}

// In the browser's time zone, with its name, so it's clear whose clock it is.
export function formatTime(iso: string): string {
  const time = new Date(iso)
  if (Number.isNaN(time.getTime())) return iso
  return time.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  })
}

const FIELD_LABELS: Record<string, string> = {
  display_name: 'Household name',
  address_line1: 'Street address',
  address_line2: 'Apartment, suite or unit',
  city: 'City',
  state: 'State',
  zip: 'ZIP code',
  address_submitted_at: 'Address updated',
  plus_one_allowance: 'Plus-ones allowed',
  rsvp_first_submitted_at: 'First RSVP',
  rsvp_updated_at: 'RSVP updated',
  deleted_at: 'Removed',
  link_token: 'Personal link',
  first_name: 'First name',
  last_name: 'Last name',
  nickname: 'Nickname',
  email: 'Email',
  phone: 'Phone',
  added_by_household: 'Added by household',
  maybe: 'Maybe (not invited yet)',
  dietary_notes: 'Dietary notes',
  // Listed only when a guest moves between households.
  household_id: 'Household number',
  status: 'Status',
  quantity: 'Quantity',
  content_type: 'File type',
  size_bytes: 'Size in bytes',
  uploaded_at: 'Uploaded',
  reviewed_at: 'Reviewed',
  r2_key: 'Photo file',
}

export function formatValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return 'Not set'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  const text = String(value)
  // An RSVP answer or a photo's review state, stored in lower case.
  if (field === 'status') return text.charAt(0).toUpperCase() + text.slice(1)
  if (field === 'phone') return formatPhone(text)
  if (field.endsWith('_at')) return formatTime(text)
  return text
}

export type ChangeDescription =
  | { note: string }
  // `before` only for an update: an insert or a delete has one value.
  | { label: string; before?: string; after: string }

export function describeChange(
  change: HistoryChange,
  action: HistoryEntry['action'],
  table?: string,
): ChangeDescription {
  const { field } = change
  const label =
    field === 'status' && table === 'rsvp_response'
      ? 'Answer'
      : (FIELD_LABELS[field] ?? field)
  if (change.hidden) {
    const changed = action === 'update' ? ' changed' : ''
    return { note: `${label}${changed} (not shown)` }
  }
  if (action === 'update') {
    return {
      label,
      before: formatValue(field, change.before),
      after: formatValue(field, change.after),
    }
  }
  const value = action === 'delete' ? change.before : change.after
  return { label, after: formatValue(field, value) }
}
