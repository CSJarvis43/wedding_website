// The review state of the Postable import: the shapes the backend returns, the admin's
// choices per row, and the functions that turn them into what is sent to confirm. Kept plain
// (no React) so the rules are easy to test. The shapes follow backend/src/wedding/
// postable_import.py, which is the source of truth.

export type FieldError = { field: string; message: string }

export type AddressFields = {
  line1: string
  line2: string
  city: string
  state: string
  zip: string
}

// What was read from the file for a row. Sent back as-is to /resolve, never to confirm.
export type SourcePerson = {
  first_name: string
  last_name: string
  email: string
  phone: string
}

export type SourceRow = {
  row: number
  names_together: string
  person1: SourcePerson
  person2: SourcePerson
  address: AddressFields & { country: string }
  too_long: string[]
}

export type MatchKind =
  | 'full_name'
  | 'names_together'
  | 'last_name'
  | 'ambiguous'
  | 'conflict'
  | 'none'
  | 'chosen'

export type Match = {
  kind: MatchKind
  household_id: number | null
  candidates: { id: number; display_name: string }[]
  message: string | null
}

export type ValueView = {
  proposed: string | null
  existing: string | null
  same: boolean
  errors: FieldError[]
}

export type PersonView = {
  slot: 1 | 2
  first_name: string
  last_name: string
  guest_id: number | null
  note: string | null
  email: ValueView
  phone: ValueView
}

export type RowPlan = {
  row: number
  names_together: string
  source: SourceRow
  match: Match
  household: { id: number; display_name: string } | null
  display_name: { postable: string; differs: boolean; errors: string[] }
  address: {
    proposed: AddressFields | null
    existing: AddressFields | null
    same: boolean
    errors: FieldError[]
  }
  people: PersonView[]
  flags: string[]
  default_action: 'apply' | 'skip'
}

export type PostablePlan = {
  rows: RowPlan[]
  households_matched: number
  rows_flagged: number
  rows_total: number
}

// What POST /api/admin/imports/postable takes (ConfirmRow in the backend).
export type ConfirmRow = {
  row: number
  household_id: number
  address: (AddressFields & { country: string }) | null
  use_new_address: boolean
  use_postable_name: boolean
  names_together: string
  people: {
    guest_id: number
    email: string | null
    phone: string | null
    use_new_email: boolean
    use_new_phone: boolean
    seen_email: string | null
    seen_phone: string | null
  }[]
  // What the preview showed as on file. The server refuses the import if a value it would
  // replace has changed since.
  seen_address: AddressFields | null
  seen_name: string
}

export type ConfirmResult = {
  addresses_saved: number
  names_changed: number
  contacts_saved: number
  rows_applied: number
}

// The admin's decisions for one row. Ticks start off: an existing value is only replaced
// when the admin picks the new one. People are keyed by slot (1 or 2).
export type PersonChoice = { useNewEmail: boolean; useNewPhone: boolean }
export type RowChoice = {
  apply: boolean
  useNewAddress: boolean
  usePostableName: boolean
  people: Record<number, PersonChoice>
}

export type ReviewRow = { plan: RowPlan; choice: RowChoice }

// Whether anything in the row could be saved: a valid address that isn't already on file, a
// valid email or phone for a guest found in the household that isn't already on file, or a
// name that can be used. Without a household there is nothing.
export function hasImportable(plan: RowPlan): boolean {
  if (!plan.household) return false
  const { address } = plan
  if (address.proposed && address.errors.length === 0 && !address.same) {
    return true
  }
  if (
    plan.people.some(
      (person) =>
        person.guest_id !== null &&
        [person.email, person.phone].some(
          (v) => v.proposed !== null && v.errors.length === 0 && !v.same,
        ),
    )
  ) {
    return true
  }
  return canUseName(plan)
}

export function canUseName(plan: RowPlan): boolean {
  return (
    plan.household !== null &&
    plan.display_name.differs &&
    plan.display_name.errors.length === 0
  )
}

export function initialChoice(plan: RowPlan): RowChoice {
  return {
    apply: plan.default_action === 'apply' && plan.household !== null,
    useNewAddress: false,
    usePostableName: false,
    people: Object.fromEntries(
      plan.people.map((p) => [
        p.slot,
        { useNewEmail: false, useNewPhone: false },
      ]),
    ),
  }
}

export function initialReview(plan: PostablePlan): ReviewRow[] {
  return plan.rows.map((row) => ({ plan: row, choice: initialChoice(row) }))
}

export function isApplied(row: ReviewRow): boolean {
  return row.choice.apply && row.plan.household !== null
}

// Whether an applied row would save anything: what is sent carries an address, a name or a
// contact. A row whose values differ from what is on file, with nothing picked, saves
// nothing, so it isn't counted, sent or checked for duplicates.
export function wouldChange(row: ReviewRow): boolean {
  if (!isApplied(row)) return false
  const sent = toConfirmRow(row)
  return (
    sent.address !== null || sent.use_postable_name || sent.people.length > 0
  )
}

// For every row that would change something and shares its household with another such row:
// the numbers of those other rows. Skipped rows don't count, so skipping or changing one
// clears the flag.
export function duplicateHouseholds(rows: ReviewRow[]): Map<number, number[]> {
  const byHousehold = new Map<number, number[]>()
  for (const row of rows) {
    if (!wouldChange(row)) continue
    const id = row.plan.household!.id
    byHousehold.set(id, [...(byHousehold.get(id) ?? []), row.plan.row])
  }
  const duplicates = new Map<number, number[]>()
  for (const numbers of byHousehold.values()) {
    if (numbers.length < 2) continue
    for (const n of numbers) {
      duplicates.set(
        n,
        numbers.filter((other) => other !== n),
      )
    }
  }
  return duplicates
}

// The server's "Same household as row N" flags describe the file as first read. The page
// shows the live ones from `duplicateHouseholds` instead.
export function staticFlags(plan: RowPlan): string[] {
  return plan.flags.filter((flag) => !/^Same household as row \d+$/.test(flag))
}

function isUsable(view: ValueView): view is ValueView & { proposed: string } {
  return view.proposed !== null && view.errors.length === 0 && !view.same
}

// What would be sent for one applied row. Only reviewed values: a part that is invalid, the
// same as on file, or would replace a stored value without being picked is left out. A
// name is sent only when it is picked (and valid). Nothing else from the file is included.
export function toConfirmRow(row: ReviewRow): ConfirmRow {
  const { plan, choice } = row
  const household = plan.household!
  const { address } = plan

  const sendAddress =
    address.proposed !== null &&
    address.errors.length === 0 &&
    !address.same &&
    (address.existing === null || choice.useNewAddress)
  const useName = choice.usePostableName && canUseName(plan)

  const people: ConfirmRow['people'] = []
  for (const person of plan.people) {
    if (person.guest_id === null) continue
    const picked = choice.people[person.slot]
    const email =
      isUsable(person.email) &&
      (person.email.existing === null || picked?.useNewEmail)
        ? person.email.proposed
        : null
    const phone =
      isUsable(person.phone) &&
      (person.phone.existing === null || picked?.useNewPhone)
        ? person.phone.proposed
        : null
    if (email === null && phone === null) continue
    people.push({
      guest_id: person.guest_id,
      email,
      phone,
      use_new_email: Boolean(picked?.useNewEmail),
      use_new_phone: Boolean(picked?.useNewPhone),
      seen_email: person.email.existing,
      seen_phone: person.phone.existing,
    })
  }

  return {
    row: plan.row,
    household_id: household.id,
    address:
      sendAddress && address.proposed
        ? { ...address.proposed, country: '' }
        : null,
    use_new_address: sendAddress && choice.useNewAddress,
    use_postable_name: useName,
    names_together: useName ? plan.names_together : '',
    people,
    seen_address: address.existing,
    seen_name: household.display_name,
  }
}

export function toConfirmRows(rows: ReviewRow[]): ConfirmRow[] {
  return rows.filter(wouldChange).map(toConfirmRow)
}
