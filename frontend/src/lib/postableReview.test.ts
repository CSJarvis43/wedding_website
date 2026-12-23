import { describe, expect, it } from 'vitest'

import {
  person,
  postablePlan,
  rowPlan,
  sourceRow,
  value,
} from '../test/postableFixtures'
import {
  duplicateHouseholds,
  hasImportable,
  initialChoice,
  initialReview,
  staticFlags,
  toConfirmRow,
  toConfirmRows,
  wouldChange,
  type ReviewRow,
} from './postableReview'

const existingAddress = {
  line1: '9 Old Example Rd',
  line2: '',
  city: 'Loveland',
  state: 'CO',
  zip: '80537',
}

function review(...plans: ReturnType<typeof rowPlan>[]): ReviewRow[] {
  return initialReview(postablePlan(plans))
}

describe('initial choices', () => {
  it('apply follows default_action, and every tick starts off', () => {
    const rows = review(
      rowPlan(2),
      rowPlan(3, { default_action: 'skip' }),
      rowPlan(4, { household: null, default_action: 'skip' }),
    )

    expect(rows.map((r) => r.choice.apply)).toEqual([true, false, false])
    for (const { choice } of rows) {
      expect(choice.useNewAddress).toBe(false)
      expect(choice.usePostableName).toBe(false)
      expect(choice.people[1]).toEqual({
        useNewEmail: false,
        useNewPhone: false,
      })
    }
  })

  it('never applies a row that has no household', () => {
    const plan = rowPlan(2, { household: null, default_action: 'apply' })

    expect(initialChoice(plan).apply).toBe(false)
  })
})

describe('hasImportable', () => {
  it('is true for a new address, a new contact, or a usable name', () => {
    expect(hasImportable(rowPlan())).toBe(true)
    const contactOnly = rowPlan(2, {
      address: { proposed: null, existing: null, same: false, errors: [] },
    })
    expect(hasImportable(contactOnly)).toBe(true)
    const nameOnly = rowPlan(2, {
      address: { proposed: null, existing: null, same: false, errors: [] },
      people: [],
      display_name: { postable: 'Jane Doe', differs: true, errors: [] },
    })
    expect(hasImportable(nameOnly)).toBe(true)
  })

  it('is false when everything is blank, invalid or the same as on file', () => {
    const nothing = rowPlan(2, {
      address: {
        proposed: { ...existingAddress },
        existing: { ...existingAddress },
        same: true,
        errors: [],
      },
      people: [
        person({
          email: value({ proposed: 'a@example.com', same: true }),
          phone: value({
            errors: [{ field: 'phone', message: 'is not a valid number' }],
          }),
        }),
        person({ slot: 2, guest_id: null }),
      ],
    })

    expect(hasImportable(nothing)).toBe(false)
  })

  it('is false without a household', () => {
    expect(hasImportable(rowPlan(2, { household: null }))).toBe(false)
  })
})

describe('duplicateHouseholds', () => {
  it('names the other applied rows that share a household', () => {
    const rows = review(rowPlan(2), rowPlan(5), rowPlan(8))

    const duplicates = duplicateHouseholds(rows)

    expect(duplicates.get(2)).toEqual([5, 8])
    expect(duplicates.get(5)).toEqual([2, 8])
    expect(duplicates.get(8)).toEqual([2, 5])
  })

  it('ignores skipped rows and rows for different households', () => {
    const rows = review(
      rowPlan(2),
      rowPlan(3, { default_action: 'skip' }),
      rowPlan(4, { household: { id: 9, display_name: 'Richard Roe' } }),
    )

    expect(duplicateHouseholds(rows).size).toBe(0)
  })

  it('clears when one row is skipped or moved to another household', () => {
    const rows = review(rowPlan(2), rowPlan(5))
    expect(duplicateHouseholds(rows).size).toBe(2)

    const skipped = rows.map((r, i) =>
      i === 1 ? { ...r, choice: { ...r.choice, apply: false } } : r,
    )
    expect(duplicateHouseholds(skipped).size).toBe(0)

    const moved = rows.map((r, i) =>
      i === 1
        ? { ...r, plan: { ...r.plan, household: { id: 9, display_name: 'X' } } }
        : r,
    )
    expect(duplicateHouseholds(moved).size).toBe(0)
  })
})

describe('staticFlags', () => {
  it("drops the server's duplicate flags and keeps the rest", () => {
    const plan = rowPlan(2, {
      flags: ['Same household as row 5', 'Nothing to import'],
    })

    expect(staticFlags(plan)).toEqual(['Nothing to import'])
  })
})

describe('toConfirmRows', () => {
  it('sends only applied rows', () => {
    const rows = review(
      rowPlan(2),
      rowPlan(3, {
        household: { id: 9, display_name: 'Richard Roe' },
        default_action: 'skip',
      }),
    )

    expect(toConfirmRows(rows).map((r) => r.row)).toEqual([2])
  })

  it('sends a household with no address the proposed one, cleaned, and the contacts', () => {
    const [sent] = toConfirmRows(review(rowPlan(2)))

    expect(sent).toEqual({
      row: 2,
      household_id: 7,
      address: {
        line1: '123 Example St',
        line2: '',
        city: 'Berthoud',
        state: 'CO',
        zip: '80513',
        country: '',
      },
      use_new_address: false,
      use_postable_name: false,
      names_together: '',
      people: [
        {
          guest_id: 11,
          email: 'jane@example.com',
          phone: '+12025550100',
          use_new_email: false,
          use_new_phone: false,
          seen_email: null,
          seen_phone: null,
        },
      ],
      seen_address: null,
      seen_name: 'Jane & John Doe',
    })
  })

  it('leaves out invalid parts, but keeps the valid ones', () => {
    const plan = rowPlan(2, {
      address: {
        proposed: { ...existingAddress, zip: 'ABCDE' },
        existing: null,
        same: false,
        errors: [{ field: 'zip', message: 'must be a ZIP code' }],
      },
      people: [
        person({
          email: value({ proposed: 'jane@example.com' }),
          phone: value({
            errors: [{ field: 'phone', message: 'is not a valid number' }],
          }),
        }),
      ],
    })

    const [sent] = toConfirmRows(review(plan))

    expect(sent.address).toBeNull()
    expect(sent.people).toEqual([
      {
        guest_id: 11,
        email: 'jane@example.com',
        phone: null,
        use_new_email: false,
        use_new_phone: false,
        seen_email: null,
        seen_phone: null,
      },
    ])
  })

  it('leaves out an existing value unless its tick is on', () => {
    const plan = rowPlan(2, {
      address: {
        proposed: { ...existingAddress, city: 'Berthoud' },
        existing: existingAddress,
        same: false,
        errors: [],
      },
      people: [
        person({
          email: value({
            proposed: 'new@example.com',
            existing: 'old@example.com',
          }),
          phone: value({ proposed: '+12025550100', existing: '+12025550111' }),
        }),
      ],
    })
    const untouched = review(plan)
    expect(toConfirmRows(untouched)).toEqual([])
    expect(toConfirmRow(untouched[0])).toMatchObject({
      address: null,
      use_new_address: false,
      people: [],
    })

    const picked = untouched.map((r) => ({
      ...r,
      choice: {
        ...r.choice,
        useNewAddress: true,
        people: { 1: { useNewEmail: true, useNewPhone: false } },
      },
    }))
    const [sent] = toConfirmRows(picked)
    expect(sent.address).toMatchObject({ city: 'Berthoud' })
    expect(sent.use_new_address).toBe(true)
    expect(sent.people).toEqual([
      {
        guest_id: 11,
        email: 'new@example.com',
        phone: null,
        use_new_email: true,
        use_new_phone: false,
        seen_email: 'old@example.com',
        seen_phone: '+12025550111',
      },
    ])
  })

  it('sends what the preview showed as on file, so a newer value is not replaced', () => {
    const plan = rowPlan(2, {
      address: {
        proposed: { ...existingAddress, city: 'Berthoud' },
        existing: existingAddress,
        same: false,
        errors: [],
      },
      people: [
        person({
          email: value({
            proposed: 'new@example.com',
            existing: 'old@example.com',
          }),
        }),
      ],
    })
    const picked = review(plan).map((r) => ({
      ...r,
      choice: {
        ...r.choice,
        useNewAddress: true,
        people: { 1: { useNewEmail: true, useNewPhone: false } },
      },
    }))

    const [sent] = toConfirmRows(picked)

    expect(sent.seen_address).toEqual(existingAddress)
    expect(sent.seen_name).toBe(plan.household!.display_name)
    expect(sent.people[0]).toMatchObject({
      seen_email: 'old@example.com',
      seen_phone: null,
    })
  })

  it('leaves out a value that is already the same, and people who were not found', () => {
    const plan = rowPlan(2, {
      address: {
        proposed: { ...existingAddress },
        existing: { ...existingAddress },
        same: true,
        errors: [],
      },
      people: [
        person({ email: value({ proposed: 'a@example.com', same: true }) }),
        person({ slot: 2, guest_id: null, note: 'Not found' }),
      ],
    })

    const [sent] = toConfirmRows(review(plan))

    expect(sent.address).toBeNull()
    expect(sent.people).toEqual([
      expect.objectContaining({ guest_id: 11, email: null }),
    ])
  })

  it("sends Names Together only when Postable's name is ticked", () => {
    const plan = rowPlan(2, {
      display_name: {
        postable: 'Jane and John Doe',
        differs: true,
        errors: [],
      },
    })
    const rows = review(plan)
    expect(toConfirmRows(rows)[0]).toMatchObject({
      use_postable_name: false,
      names_together: '',
    })

    const ticked = rows.map((r) => ({
      ...r,
      choice: { ...r.choice, usePostableName: true },
    }))
    expect(toConfirmRows(ticked)[0]).toMatchObject({
      use_postable_name: true,
      names_together: 'Jane and John Doe',
    })
  })

  it('never sends a name that has errors, even if ticked', () => {
    const plan = rowPlan(2, {
      display_name: {
        postable: 'x',
        differs: true,
        errors: ["contains characters that aren't allowed"],
      },
    })
    const ticked = review(plan).map((r) => ({
      ...r,
      choice: { ...r.choice, usePostableName: true },
    }))

    expect(toConfirmRows(ticked)[0]).toMatchObject({
      use_postable_name: false,
      names_together: '',
    })
  })

  it('has no source, no file data and only the ConfirmRow keys', () => {
    const plan = rowPlan(2)
    plan.source = {
      ...sourceRow(2),
      person1: { ...sourceRow(2).person1, first_name: 'SOURCE-SENTINEL' },
    }

    const body = JSON.stringify(toConfirmRows(review(plan)))

    expect(body).not.toContain('SOURCE-SENTINEL')
    expect(body).not.toContain('source')
    expect(Object.keys(toConfirmRows(review(plan))[0]).sort()).toEqual([
      'address',
      'household_id',
      'names_together',
      'people',
      'row',
      'seen_address',
      'seen_name',
      'use_new_address',
      'use_postable_name',
    ])
  })
})

describe('rows that would change nothing', () => {
  const differing = () =>
    rowPlan(2, {
      address: {
        proposed: {
          line1: '123 Example St',
          line2: '',
          city: 'Berthoud',
          state: 'CO',
          zip: '80513',
        },
        existing: existingAddress,
        same: false,
        errors: [],
      },
      people: [],
    })

  it('is not counted, sent or a duplicate until the new value is picked', () => {
    const rows = review(differing(), { ...differing(), row: 3 })
    expect(rows.every((r) => r.choice.apply)).toBe(true)

    expect(wouldChange(rows[0])).toBe(false)
    expect(toConfirmRows(rows)).toEqual([])
    expect(duplicateHouseholds(rows).size).toBe(0)
  })

  it('counts once the new address is ticked', () => {
    const rows = review(differing()).map((r) => ({
      ...r,
      choice: { ...r.choice, useNewAddress: true },
    }))

    expect(wouldChange(rows[0])).toBe(true)
    expect(toConfirmRows(rows).map((r) => r.row)).toEqual([2])
  })
})
