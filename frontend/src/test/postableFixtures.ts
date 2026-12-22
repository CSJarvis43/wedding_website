import type {
  PersonView,
  PostablePlan,
  RowPlan,
  SourceRow,
  ValueView,
} from '../lib/postableReview'

// Fake rows in the shape the backend returns (fields as in postable_import.py). Fake data only.

export const blankValue = (): ValueView => ({
  proposed: null,
  existing: null,
  same: false,
  errors: [],
})

export function value(overrides: Partial<ValueView> = {}): ValueView {
  return { ...blankValue(), ...overrides }
}

export function sourceRow(number: number): SourceRow {
  return {
    row: number,
    names_together: 'Jane and John Doe',
    person1: {
      first_name: 'Jane',
      last_name: 'Doe',
      email: 'jane@example.com',
      phone: '2025550100',
    },
    person2: { first_name: '', last_name: '', email: '', phone: '' },
    address: {
      line1: '123 Example St',
      line2: '',
      city: 'Berthoud',
      state: 'Colorado',
      zip: '80513',
      country: '',
    },
    too_long: [],
  }
}

export function person(overrides: Partial<PersonView> = {}): PersonView {
  return {
    slot: 1,
    first_name: 'Jane',
    last_name: 'Doe',
    guest_id: 11,
    note: null,
    email: value({ proposed: 'jane@example.com' }),
    phone: value({ proposed: '+12025550100' }),
    ...overrides,
  }
}

// A row matched by guest name to household 7, with a new address and contacts for Jane.
export function rowPlan(number = 2, overrides: Partial<RowPlan> = {}): RowPlan {
  return {
    row: number,
    names_together: 'Jane and John Doe',
    source: sourceRow(number),
    match: {
      kind: 'full_name',
      household_id: 7,
      candidates: [],
      message: null,
    },
    household: { id: 7, display_name: 'Jane & John Doe' },
    display_name: { postable: 'Jane and John Doe', differs: false, errors: [] },
    address: {
      proposed: {
        line1: '123 Example St',
        line2: '',
        city: 'Berthoud',
        state: 'CO',
        zip: '80513',
      },
      existing: null,
      same: false,
      errors: [],
    },
    people: [person()],
    flags: [],
    default_action: 'apply',
    ...overrides,
  }
}

export function postablePlan(rows: RowPlan[]): PostablePlan {
  return {
    rows,
    households_matched: rows.filter((r) => r.household).length,
    rows_flagged: rows.filter((r) => r.flags.length > 0).length,
    rows_total: rows.length,
  }
}
