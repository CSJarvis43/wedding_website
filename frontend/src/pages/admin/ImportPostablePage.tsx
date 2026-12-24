import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { useId, useRef, useState } from 'react'

import { SectionHeading } from '@/components/layout/SectionHeading'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { ErrorNote } from '@/components/ui/error-note'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { TextLink } from '@/components/ui/text-link'
import { apiGet, apiPost, apiUpload } from '@/lib/api'
import {
  duplicateHouseholds,
  hasImportable,
  initialChoice,
  initialReview,
  staticFlags,
  toConfirmRows,
  wouldChange,
  type ConfirmResult,
  type AddressFields,
  type FieldError,
  type MatchKind,
  type PersonChoice,
  type PersonView,
  type PostablePlan,
  type RowPlan,
  type ReviewRow,
  type ValueView,
} from '@/lib/postableReview'
import { useLoginRedirect } from '@/lib/useLoginRedirect'

import { AdminLayout } from './AdminLayout'
import { BackLink } from './BackLink'
import { errorMessage, isUnauthorized, plural } from './importHelpers'
import { Alert } from './importParts'

type HouseholdSummary = {
  id: number
  display_name: string
  guest_count: number // invited guests
  maybe_count: number
}

const MATCH_WORDS: Record<MatchKind, string> = {
  full_name: 'Matched by guest name',
  names_together: 'Matched by Names Together',
  last_name: 'Matched by last name only: check it',
  ambiguous: 'Several households could match',
  conflict: 'Several households could match',
  none: 'No match',
  chosen: 'Household chosen by you',
}

const FIELD_LABELS: Record<string, string> = {
  line1: 'Address line 1',
  line2: 'Address line 2',
  city: 'City',
  state: 'State',
  zip: 'ZIP',
  country: 'Country',
  email: 'Email',
  phone: 'Phone',
}

const labelClass =
  'font-body text-xs font-medium tracking-caps text-sage-deep uppercase'

function Errors({ errors, wont }: { errors: FieldError[]; wont: string }) {
  return (
    <ErrorNote className="mt-1">
      <ul>
        {errors.map((error, i) => (
          <li key={i}>
            {FIELD_LABELS[error.field] ?? 'Value'} {error.message}
          </li>
        ))}
      </ul>
      <p>{wont}</p>
    </ErrorNote>
  )
}

function AddressLines({ address }: { address: AddressFields }) {
  return (
    <div>
      <p>{address.line1}</p>
      {address.line2 && <p>{address.line2}</p>}
      <p>
        {address.city}, {address.state} {address.zip}
      </p>
    </div>
  )
}

function ContactValue({
  label,
  noun,
  guestName,
  view,
  picked,
  busy,
  onPick,
}: {
  label: string
  noun: string
  guestName: string
  view: ValueView
  picked: boolean
  busy: boolean
  onPick: (picked: boolean) => void
}) {
  const valuesId = useId()
  const differs =
    view.errors.length === 0 &&
    view.proposed !== null &&
    view.existing !== null &&
    !view.same
  return (
    <div className="min-w-0">
      <dt className={labelClass}>{label}</dt>
      <dd className="break-words">
        {view.errors.length > 0 ? (
          <Errors
            errors={view.errors}
            wont={`This ${noun} won't be imported.`}
          />
        ) : differs ? (
          <>
            <div id={valuesId}>
              <p className="text-ink-muted">On file: {view.existing}</p>
              <p>In Postable: {view.proposed}</p>
            </div>
            <Checkbox
              checked={picked}
              aria-disabled={busy || undefined}
              aria-describedby={valuesId}
              onCheckedChange={onPick}
            >
              Use new {noun} <span className="sr-only">for {guestName}</span>
            </Checkbox>
          </>
        ) : view.proposed ? (
          <>
            <span>{view.proposed}</span>
            {view.same && <p className="text-ink-muted">Same as on file</p>}
          </>
        ) : (
          <span className="text-ink-muted">None in Postable</span>
        )}
        {view.errors.length > 0 && view.existing && (
          <p className="text-ink-muted">On file: {view.existing}</p>
        )}
        {view.errors.length === 0 && !view.proposed && view.existing && (
          <p className="text-ink-muted">On file: {view.existing}</p>
        )}
      </dd>
    </div>
  )
}

function Person({
  person,
  choice,
  busy,
  onChoice,
}: {
  person: PersonView
  choice: PersonChoice
  busy: boolean
  onChoice: (next: PersonChoice) => void
}) {
  const guestName = `${person.first_name} ${person.last_name}`
  return (
    <div className="border-t border-line pt-3 first:border-t-0 first:pt-0">
      <p className="font-display text-lg text-ink">{guestName}</p>
      {person.note && <p className="text-ink-muted">{person.note}</p>}
      <dl className="mt-2 grid gap-3 sm:grid-cols-2">
        <ContactValue
          label="Email"
          noun="email"
          guestName={guestName}
          view={person.email}
          picked={choice.useNewEmail}
          busy={busy}
          onPick={(useNewEmail) => onChoice({ ...choice, useNewEmail })}
        />
        <ContactValue
          label="Phone"
          noun="phone"
          guestName={guestName}
          view={person.phone}
          picked={choice.useNewPhone}
          busy={busy}
          onPick={(useNewPhone) => onChoice({ ...choice, useNewPhone })}
        />
      </dl>
    </div>
  )
}

// Never disabled: that drops focus and cuts off typing a household's name.
function HouseholdSelect({
  id,
  plan,
  households,
  chosen,
  onChoose,
}: {
  id: string
  plan: RowPlan
  households: HouseholdSummary[]
  // The household being looked up, shown in place of the planned one.
  chosen: number | null
  onChoose: (householdId: number) => void
}) {
  const current = plan.household
  const options =
    current && !households.some((h) => h.id === current.id)
      ? [
          {
            id: current.id,
            display_name: current.display_name,
            guest_count: 0,
            maybe_count: 0,
          },
        ]
      : []
  return (
    <div className="relative mt-1">
      <select
        id={id}
        value={String(chosen ?? current?.id ?? '')}
        onChange={(event) => onChoose(Number(event.target.value))}
        className="h-11 w-full appearance-none border border-field-border bg-surface pr-10 pl-3 text-base text-ink"
      >
        {!current && (
          <option value="" disabled>
            Choose a household
          </option>
        )}
        {[...options, ...households].map((h) => (
          <option key={h.id} value={h.id}>
            {h.display_name},{' '}
            {plural(h.guest_count + h.maybe_count, 'guest', 'guests')}
          </option>
        ))}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-ink"
      />
    </div>
  )
}

// How many new values the admin has picked in a row.
function picks(choice: ReviewRow['choice']) {
  return [
    choice.useNewAddress,
    choice.usePostableName,
    ...Object.values(choice.people).flatMap((p) => [
      p.useNewEmail,
      p.useNewPhone,
    ]),
  ].filter(Boolean).length
}

function RowPanel({
  item,
  households,
  sameAs,
  onChange,
  onResolveStart,
  onResolveEnd,
}: {
  item: ReviewRow
  households: HouseholdSummary[]
  // The other applied rows for this row's household.
  sameAs: number[]
  onChange: (next: ReviewRow, generation?: number) => void
  // The page tracks lookups still in flight, and which preview they belong to.
  onResolveStart: () => number
  onResolveEnd: (generation: number) => void
}) {
  const { plan } = item
  const headingId = useId()
  const selectId = useId()
  // State, not resolve.variables: the query library renders too late to hold the select.
  const [chosen, setChosen] = useState<number | null>(null)
  // The result replaces the row's ticks, so they wait for it.
  const busy = chosen !== null
  // Latest choice wins: only the newest lookup may replace the row or clear `chosen`. These
  // callbacks run for superseded lookups too, so each one is still counted as finished.
  const attempts = useRef(0)
  const resolve = useMutation({
    mutationFn: ({ householdId }: { householdId: number; attempt: number }) =>
      apiPost<RowPlan>('/api/admin/imports/postable/resolve', {
        row: plan.source,
        household_id: householdId,
      }),
    onMutate: () => onResolveStart(),
    onSuccess: (next, { attempt }, generation) => {
      if (attempt !== attempts.current) return
      onChange({ plan: next, choice: initialChoice(next) }, generation)
    },
    onSettled: (_data, _error, { attempt }, generation) => {
      if (attempt === attempts.current) setChosen(null)
      if (generation !== undefined) onResolveEnd(generation)
    },
  })
  useLoginRedirect(resolve.error)
  const addressId = useId()
  const nameId = useId()
  const setChoice = (patch: Partial<ReviewRow['choice']>) => {
    const choice = { ...item.choice, ...patch }
    // Picking a new value asks for it to be saved, so its row is included.
    if (picks(choice) > picks(item.choice)) choice.apply = true
    onChange({ ...item, choice })
  }
  const reasonId = useId()
  const importable = hasImportable(plan)
  const nothingToChange =
    item.choice.apply && plan.household !== null && !wouldChange(item)
  const reason = plan.household
    ? 'Nothing valid is left to import in this row.'
    : 'Choose a household to import this row.'
  const flags = [
    ...staticFlags(plan),
    ...sameAs.map((n) => `Same household as row ${n}`),
  ]
  const { address } = plan
  const addressDiffers =
    address.proposed !== null &&
    address.existing !== null &&
    address.errors.length === 0 &&
    !address.same

  return (
    <section
      aria-labelledby={headingId}
      className="border border-line bg-surface p-4 break-words min-[480px]:p-6"
    >
      <h2 id={headingId} className="flex flex-col gap-1">
        <span className={labelClass}>Row {plan.row}</span>{' '}
        <span className="font-display text-2xl text-ink">
          {plan.names_together || 'No name in this row'}
        </span>
      </h2>
      <p className="mt-2 text-ink">{MATCH_WORDS[plan.match.kind]}</p>
      {plan.match.candidates.length > 0 && (
        <p className="text-ink-muted">
          Could be:{' '}
          {plan.match.candidates.map((c) => c.display_name).join(', ')}
        </p>
      )}
      {flags.length > 0 && (
        <ErrorNote className="mt-3">
          <ul className="flex flex-col gap-1">
            {flags.map((flag) => (
              <li key={flag}>{flag}</li>
            ))}
          </ul>
        </ErrorNote>
      )}

      <div className="mt-4 grid gap-6 border-t border-line pt-4 md:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <div>
            <Label htmlFor={selectId}>Household</Label>
            <HouseholdSelect
              id={selectId}
              plan={plan}
              households={households}
              chosen={chosen}
              onChoose={(id) => {
                setChosen(id)
                resolve.mutate({
                  householdId: id,
                  attempt: ++attempts.current,
                })
              }}
            />
            {resolve.isError && !isUnauthorized(resolve.error) && (
              <ErrorNote role="alert" className="mt-2">
                {errorMessage(
                  resolve.error,
                  "Couldn't change the household. Try again.",
                )}
              </ErrorNote>
            )}
            {busy && (
              <p className="mt-2 text-sm text-ink-muted">
                Looking up household…
              </p>
            )}
          </div>
          {plan.household && plan.display_name.differs && (
            <div>
              <h3 className={labelClass}>Household name</h3>
              <div id={nameId}>
                <p className="text-ink-muted">
                  On file: {plan.household.display_name}
                </p>
                <p>In Postable: {plan.display_name.postable}</p>
              </div>
              {plan.display_name.errors.length > 0 ? (
                <Errors
                  errors={plan.display_name.errors.map((message) => ({
                    field: 'name',
                    message,
                  }))}
                  wont="This name won't be used."
                />
              ) : (
                <Checkbox
                  checked={item.choice.usePostableName}
                  aria-disabled={busy || undefined}
                  aria-describedby={nameId}
                  onCheckedChange={(usePostableName) =>
                    setChoice({ usePostableName })
                  }
                >
                  Use Postable&apos;s name
                </Checkbox>
              )}
            </div>
          )}
          <div>
            <h3 className={labelClass}>Address</h3>
            {addressDiffers ? (
              <>
                <div id={addressId}>
                  <p className="text-ink-muted">On file:</p>
                  <AddressLines address={address.existing!} />
                  <p className="mt-2 text-ink-muted">In Postable:</p>
                  <AddressLines address={address.proposed!} />
                </div>
                <Checkbox
                  checked={item.choice.useNewAddress}
                  aria-disabled={busy || undefined}
                  aria-describedby={addressId}
                  onCheckedChange={(useNewAddress) =>
                    setChoice({ useNewAddress })
                  }
                >
                  Use the new address
                </Checkbox>
              </>
            ) : (
              <>
                {address.proposed ? (
                  <AddressLines address={address.proposed} />
                ) : (
                  <p className="text-ink-muted">No address in Postable</p>
                )}
                {address.same && (
                  <p className="text-ink-muted">Same as the address on file</p>
                )}
                {address.existing && !address.same && (
                  <div className="mt-2">
                    <p className="text-ink-muted">On file:</p>
                    <AddressLines address={address.existing} />
                  </div>
                )}
              </>
            )}
            {address.errors.length > 0 && (
              <Errors
                errors={address.errors}
                wont="This address won't be imported."
              />
            )}
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <h3 className={labelClass}>Guests</h3>
          {plan.people.length === 0 && (
            <p className="text-ink-muted">No guest in Postable</p>
          )}
          {plan.people.map((person) => (
            <Person
              key={person.slot}
              person={person}
              busy={busy}
              choice={
                item.choice.people[person.slot] ?? {
                  useNewEmail: false,
                  useNewPhone: false,
                }
              }
              onChoice={(next) =>
                setChoice({
                  people: { ...item.choice.people, [person.slot]: next },
                })
              }
            />
          ))}
        </div>
      </div>

      <div className="mt-4 border-t border-line pt-2">
        <Checkbox
          checked={item.choice.apply}
          disabled={!importable}
          aria-disabled={busy || undefined}
          aria-describedby={importable ? undefined : reasonId}
          onCheckedChange={(apply) =>
            onChange({ ...item, choice: { ...item.choice, apply } })
          }
        >
          Import this row
        </Checkbox>
        {nothingToChange && (
          <p className="text-sm text-ink-muted">
            Nothing will change unless you pick a new value
          </p>
        )}
        {!importable && (
          <p id={reasonId} className="text-sm text-ink-muted">
            {reason}
          </p>
        )}
      </div>
    </section>
  )
}

function resultText(result: ConfirmResult) {
  const parts = [plural(result.addresses_saved, 'address', 'addresses')]
  if (result.names_changed > 0) {
    parts.push(
      plural(result.names_changed, 'household name', 'household names'),
    )
  }
  parts.push(plural(result.contacts_saved, 'guest', 'guests'))
  const last = parts.pop()
  return `Updated ${parts.join(', ')} and ${last}.`
}

function Summary({ plan }: { plan: PostablePlan }) {
  return (
    <ul
      aria-label="Summary"
      className="flex flex-wrap gap-x-6 gap-y-2 border-y border-line py-4 text-ink"
    >
      <li>{plural(plan.rows_total, 'row', 'rows')}</li>
      <li>{plan.households_matched} matched to a household</li>
      {plan.rows_flagged > 0 && (
        <li>{plural(plan.rows_flagged, 'row to check', 'rows to check')}</li>
      )}
    </ul>
  )
}

export function ImportPostablePage() {
  const fileInputId = useId()
  const helpId = useId()
  const duplicateId = useId()
  const [file, setFile] = useState<File | null>(null)
  const [rows, setRows] = useState<ReviewRow[]>([])
  // Household lookups still running for the current preview. A lookup that finishes after
  // a new file was chosen belongs to the old preview and is dropped.
  const previewGeneration = useRef(0)
  const [resolving, setResolving] = useState(0)
  const newPreview = () => {
    previewGeneration.current += 1
    setResolving(0)
  }
  const preview = useMutation({
    mutationFn: (upload: File) =>
      apiUpload<PostablePlan>('/api/admin/imports/postable/preview', upload),
    onMutate: () => previewGeneration.current,
    // A new file's preview runs while an older one may still be on its way. Only the newest
    // may fill the review: this handler runs for every one of them.
    onSuccess: (plan, _upload, generation) => {
      if (generation === previewGeneration.current) setRows(initialReview(plan))
    },
  })
  useLoginRedirect(preview.error)
  const households = useQuery({
    queryKey: ['admin', 'households'],
    queryFn: () => apiGet<HouseholdSummary[]>('/api/admin/households'),
  })
  useLoginRedirect(households.error)
  const queryClient = useQueryClient()
  const confirm = useMutation({
    mutationFn: (body: ReturnType<typeof toConfirmRows>) =>
      apiPost<ConfirmResult>('/api/admin/imports/postable', { rows: body }),
    onSuccess: () => {
      preview.reset()
      setRows([])
      void queryClient.invalidateQueries({ queryKey: ['admin', 'households'] })
      // Household pages already read hold the old details.
      void queryClient.invalidateQueries({
        queryKey: ['admin', 'household'],
        refetchType: 'all',
      })
    },
  })
  useLoginRedirect(confirm.error)
  const duplicates = duplicateHouseholds(rows)
  const toSend = toConfirmRows(rows)
  // Why Import is off, if it is. A lookup in flight comes first: the rows may change.
  const blockedReason =
    resolving > 0
      ? 'Waiting for household details…'
      : duplicates.size > 0
        ? 'Two rows are for the same household. Skip one or change its household first.'
        : toSend.length === 0
          ? 'Nothing will change yet. Tick a row, or pick a new value in one.'
          : null

  return (
    <AdminLayout nav>
      <BackLink />
      <SectionHeading
        level={1}
        className="mt-2 [&_h1]:text-[34px] md:[&_h1]:text-5xl"
      >
        Import Postable addresses
      </SectionHeading>

      <p className="mt-6 max-w-[720px] text-ink">
        Export your address book from Postable and upload it here. Each row is
        matched to a household you already have. You check every row before
        anything is saved. Nothing is created, and values already on file are
        only replaced when you pick the new one.
      </p>

      <form
        className="mt-8 flex max-w-[720px] flex-col gap-4 sm:flex-row sm:items-end"
        onSubmit={(event) => {
          event.preventDefault()
          if (!file || preview.isPending) return
          confirm.reset()
          newPreview()
          preview.mutate(file)
        }}
      >
        <div className="flex flex-1 flex-col gap-2">
          <Label htmlFor={fileInputId}>Spreadsheet</Label>
          <Input
            id={fileInputId}
            type="file"
            accept=".csv,.xlsx"
            aria-describedby={helpId}
            className="h-11 py-2 text-[15px] file:mr-4 file:h-full file:border-0 file:bg-lilac-wash file:px-3 file:text-ink"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null)
              newPreview()
              preview.reset()
              confirm.reset()
              setRows([])
            }}
          />
          <p id={helpId} className="text-sm text-ink-muted">
            The .xlsx or .csv from Postable, up to 1 MB and 1,000 rows.
          </p>
        </div>
        <Button
          type="submit"
          variant="secondary"
          className="h-11 min-h-11 sm:mb-7"
          disabled={!file}
          pending={preview.isPending}
          pendingLabel="Reading…"
        >
          Preview
        </Button>
      </form>

      {preview.isPending && <p className="mt-6 text-ink-muted">Reading…</p>}
      {preview.isError && !isUnauthorized(preview.error) && (
        <Alert>
          {errorMessage(preview.error, "Couldn't preview the file. Try again.")}
        </Alert>
      )}
      {confirm.data && (
        <div className="mt-10 border-y border-line py-4" role="status">
          <p className="text-ink">{resultText(confirm.data)}</p>
          <p className="mt-2">
            <TextLink to="/admin">Back to households</TextLink>
          </p>
        </div>
      )}
      {preview.data?.rows.length === 0 && (
        <p className="mt-10 text-ink">This file has no rows to import.</p>
      )}
      {preview.data && preview.data.rows.length > 0 && (
        <div className="mt-10">
          <Summary plan={preview.data} />
          <ul className="mt-6 flex flex-col gap-6">
            {rows.map((item) => (
              <li key={item.plan.row}>
                <RowPanel
                  item={item}
                  households={households.data ?? []}
                  sameAs={duplicates.get(item.plan.row) ?? []}
                  onChange={(next, generation) => {
                    if (
                      generation !== undefined &&
                      generation !== previewGeneration.current
                    )
                      return
                    setRows((all) =>
                      all.map((r) => (r.plan.row === next.plan.row ? next : r)),
                    )
                  }}
                  onResolveStart={() => {
                    setResolving((n) => n + 1)
                    return previewGeneration.current
                  }}
                  onResolveEnd={(generation) => {
                    if (generation === previewGeneration.current) {
                      setResolving((n) => Math.max(0, n - 1))
                    }
                  }}
                />
              </li>
            ))}
          </ul>
          {confirm.isError && !isUnauthorized(confirm.error) && (
            <Alert>
              {errorMessage(
                confirm.error,
                "Couldn't save the import. Try again.",
              )}
            </Alert>
          )}
          <div className="mt-10">
            <Button
              className="h-11 min-h-11"
              aria-describedby={blockedReason ? duplicateId : undefined}
              disabled={blockedReason !== null}
              pending={confirm.isPending}
              pendingLabel="Importing…"
              onClick={() => confirm.mutate(toSend)}
            >
              Import {plural(toSend.length, 'row', 'rows')}
            </Button>
            {blockedReason && (
              <p id={duplicateId} className="mt-2 text-ink-muted">
                {blockedReason}
              </p>
            )}
          </div>
        </div>
      )}
    </AdminLayout>
  )
}
