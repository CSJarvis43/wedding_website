import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  ACTION_LABELS,
  ACTOR_LABELS,
  describeChange,
  formatTime,
  formatValue,
  type HistoryChange,
  TABLE_LABELS,
} from './auditFormat'

beforeEach(() => {
  vi.stubEnv('TZ', 'America/Denver')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

const change = (field: string, rest: Partial<HistoryChange> = {}) => ({
  field,
  before: null,
  after: null,
  hidden: false,
  ...rest,
})

describe('audit labels', () => {
  it('names the tables, actions and actors', () => {
    expect(TABLE_LABELS).toEqual({
      household: 'Household',
      guest: 'Guest',
      rsvp_response: 'RSVP answer',
      event_invitee: 'Event invite',
      photo: 'Photo',
      registry_claim: 'Gift claim',
    })
    expect(ACTION_LABELS).toEqual({
      insert: 'Added',
      update: 'Changed',
      delete: 'Deleted',
    })
    expect(ACTOR_LABELS).toEqual({
      admin: 'Admin',
      household: 'Household',
      system: 'System',
    })
  })
})

describe('formatTime', () => {
  it('gives the local date and time with the zone name', () => {
    expect(formatTime('2027-01-02T19:30:00Z')).toBe('Jan 2, 2027, 12:30 PM MST')
    expect(formatTime('2027-07-02T19:30:00.123456+00:00')).toBe(
      'Jul 2, 2027, 1:30 PM MDT',
    )
  })

  it('leaves what is not a time as it is', () => {
    expect(formatTime('soon')).toBe('soon')
  })
})

describe('formatValue', () => {
  it.each([
    ['nickname', null, 'Not set'],
    ['nickname', '', 'Not set'],
    ['added_by_household', true, 'Yes'],
    ['added_by_household', false, 'No'],
    ['status', 'yes', 'Yes'],
    ['status', 'no', 'No'],
    ['status', 'maybe', 'Maybe'],
    ['status', 'approved', 'Approved'],
    ['phone', '+12025550100', '(202) 555-0100'],
    ['deleted_at', '2027-01-02T19:30:00Z', 'Jan 2, 2027, 12:30 PM MST'],
    ['rsvp_updated_at', '2027-01-02T19:30:00Z', 'Jan 2, 2027, 12:30 PM MST'],
    ['plus_one_allowance', 0, '0'],
    ['dietary_notes', 'yes', 'yes'],
  ])('shows %s %j as %s', (field, value, shown) => {
    expect(formatValue(field, value)).toBe(shown)
  })
})

describe('describeChange', () => {
  it.each([
    ['display_name', 'Household name'],
    ['address_line1', 'Street address'],
    ['address_line2', 'Apartment, suite or unit'],
    ['city', 'City'],
    ['state', 'State'],
    ['zip', 'ZIP code'],
    ['address_submitted_at', 'Address updated'],
    ['plus_one_allowance', 'Plus-ones allowed'],
    ['rsvp_first_submitted_at', 'First RSVP'],
    ['rsvp_updated_at', 'RSVP updated'],
    ['deleted_at', 'Removed'],
    ['first_name', 'First name'],
    ['last_name', 'Last name'],
    ['nickname', 'Nickname'],
    ['email', 'Email'],
    ['phone', 'Phone'],
    ['added_by_household', 'Added by household'],
    ['dietary_notes', 'Dietary notes'],
    ['household_id', 'Household number'],
    ['status', 'Status'],
    ['quantity', 'Quantity'],
    ['content_type', 'File type'],
    ['size_bytes', 'Size in bytes'],
    ['uploaded_at', 'Uploaded'],
    ['reviewed_at', 'Reviewed'],
  ])('labels %s as %s', (field, label) => {
    expect(describeChange(change(field), 'update')).toMatchObject({ label })
  })

  it('calls an RSVP status the answer', () => {
    expect(
      describeChange(change('status'), 'update', 'rsvp_response'),
    ).toMatchObject({ label: 'Answer' })
  })

  it('shows a field it does not know by name', () => {
    expect(describeChange(change('shoe_size'), 'update')).toMatchObject({
      label: 'shoe_size',
    })
  })

  it('gives old and new for an update', () => {
    expect(
      describeChange(change('nickname', { after: 'JD' }), 'update'),
    ).toEqual({ label: 'Nickname', before: 'Not set', after: 'JD' })
  })

  it('gives one value for an insert or a delete', () => {
    expect(
      describeChange(change('city', { after: 'Anytown' }), 'insert'),
    ).toEqual({ label: 'City', after: 'Anytown' })
    expect(
      describeChange(change('city', { before: 'Anytown' }), 'delete'),
    ).toEqual({ label: 'City', after: 'Anytown' })
  })

  it.each([
    ['link_token', 'update', 'Personal link changed (not shown)'],
    ['link_token', 'insert', 'Personal link (not shown)'],
    ['r2_key', 'update', 'Photo file changed (not shown)'],
    ['r2_key', 'delete', 'Photo file (not shown)'],
    ['shoe_size', 'update', 'shoe_size changed (not shown)'],
  ] as const)('never prints a hidden %s (%s)', (field, action, note) => {
    // The server sends no values for these. Were it to, they still wouldn't be shown.
    const described = describeChange(
      change(field, { hidden: true, before: 'old-fake', after: 'new-fake' }),
      action,
    )
    expect(described).toEqual({ note })
  })
})
