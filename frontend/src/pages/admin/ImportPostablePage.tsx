import { useMutation } from '@tanstack/react-query'
import { ArrowLeft, CircleAlert } from 'lucide-react'
import { useId, useState } from 'react'
import { Link } from 'react-router'

import { SectionHeading } from '@/components/layout/SectionHeading'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { apiUpload } from '@/lib/api'
import {
  hasImportable,
  initialReview,
  staticFlags,
  type AddressFields,
  type FieldError,
  type MatchKind,
  type PersonView,
  type PostablePlan,
  type ReviewRow,
  type ValueView,
} from '@/lib/postableReview'
import { useLoginRedirect } from '@/lib/useLoginRedirect'

import { AdminLayout } from './AdminLayout'
import { errorMessage, isUnauthorized, plural } from './importHelpers'
import { Alert } from './importParts'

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

const labelClass = 'text-xs font-medium tracking-caps text-sage-deep uppercase'

function Errors({ errors, wont }: { errors: FieldError[]; wont: string }) {
  return (
    <div className="mt-1 flex items-start gap-2 border-l-2 border-fig pl-3 text-ink">
      <CircleAlert aria-hidden="true" className="mt-1 size-4 shrink-0" />
      <div>
        <ul>
          {errors.map((error, i) => (
            <li key={i}>
              {FIELD_LABELS[error.field] ?? 'Value'} {error.message}
            </li>
          ))}
        </ul>
        <p>{wont}</p>
      </div>
    </div>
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
  view,
}: {
  label: string
  noun: string
  view: ValueView
}) {
  return (
    <div>
      <dt className={labelClass}>{label}</dt>
      <dd className="break-words">
        {view.errors.length > 0 ? (
          <Errors
            errors={view.errors}
            wont={`This ${noun} won't be imported.`}
          />
        ) : view.proposed ? (
          view.proposed
        ) : (
          <span className="text-ink-muted">None in Postable</span>
        )}
      </dd>
    </div>
  )
}

function Person({ person }: { person: PersonView }) {
  return (
    <div className="border-t border-line pt-3 first:border-t-0 first:pt-0">
      <p className="font-display text-lg text-ink">
        {person.first_name} {person.last_name}
      </p>
      {person.note && <p className="text-ink-muted">{person.note}</p>}
      <dl className="mt-2 grid gap-3 sm:grid-cols-2">
        <ContactValue label="Email" noun="email" view={person.email} />
        <ContactValue label="Phone" noun="phone" view={person.phone} />
      </dl>
    </div>
  )
}

function RowPanel({ item }: { item: ReviewRow }) {
  const { plan } = item
  const headingId = useId()
  const reasonId = useId()
  const importable = hasImportable(plan)
  const reason = plan.household
    ? 'Nothing valid is left to import in this row.'
    : 'Choose a household to import this row.'
  const flags = staticFlags(plan)
  const { address } = plan

  return (
    <section
      aria-labelledby={headingId}
      className="border border-line bg-surface p-4 min-[480px]:p-6"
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
        <ul className="mt-3 flex flex-col gap-1 border-l-2 border-fig pl-3 text-ink">
          {flags.map((flag) => (
            <li key={flag}>{flag}</li>
          ))}
        </ul>
      )}

      <div className="mt-4 grid gap-6 border-t border-line pt-4 md:grid-cols-2">
        <div className="flex flex-col gap-4">
          <div>
            <h3 className={labelClass}>Household</h3>
            <p className="min-h-11 py-2 text-ink">
              {plan.household?.display_name ?? 'None chosen'}
            </p>
          </div>
          <div>
            <h3 className={labelClass}>Address</h3>
            {address.proposed ? (
              <AddressLines address={address.proposed} />
            ) : (
              <p className="text-ink-muted">No address in Postable</p>
            )}
            {address.errors.length > 0 && (
              <Errors
                errors={address.errors}
                wont="This address won't be imported."
              />
            )}
          </div>
        </div>
        <div className="flex flex-col gap-4">
          <h3 className={labelClass}>Guests</h3>
          {plan.people.length === 0 && (
            <p className="text-ink-muted">No guest in Postable</p>
          )}
          {plan.people.map((person) => (
            <Person key={person.slot} person={person} />
          ))}
        </div>
      </div>

      <div className="mt-4 border-t border-line pt-2">
        <Checkbox
          checked={item.choice.apply}
          disabled={!importable}
          aria-describedby={importable ? undefined : reasonId}
          onCheckedChange={() => {}}
        >
          Import this row
        </Checkbox>
        {!importable && (
          <p id={reasonId} className="text-sm text-ink-muted">
            {reason}
          </p>
        )}
      </div>
    </section>
  )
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
  const [file, setFile] = useState<File | null>(null)
  const [rows, setRows] = useState<ReviewRow[]>([])
  const preview = useMutation({
    mutationFn: (upload: File) =>
      apiUpload<PostablePlan>('/api/admin/imports/postable/preview', upload),
    onSuccess: (plan) => setRows(initialReview(plan)),
  })
  useLoginRedirect(preview.error)

  return (
    <AdminLayout
      actions={
        <Link
          to="/admin"
          className="inline-flex min-h-11 items-center gap-2 text-xs font-medium tracking-caps text-ink uppercase hover:text-lilac-deep"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          Households
        </Link>
      }
    >
      <SectionHeading
        level={1}
        className="[&_h1]:text-[34px] md:[&_h1]:text-5xl"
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
          if (!file) return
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
              preview.reset()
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
          disabled={!file || preview.isPending}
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
      {preview.data && (
        <div className="mt-10">
          <Summary plan={preview.data} />
          <ul className="mt-6 flex flex-col gap-6">
            {rows.map((item) => (
              <li key={item.plan.row}>
                <RowPanel item={item} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </AdminLayout>
  )
}
