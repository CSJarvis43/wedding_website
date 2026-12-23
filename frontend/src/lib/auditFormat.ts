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
  return new Date(iso).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  })
}
