import { useMutation, useQueryClient } from '@tanstack/react-query'
import { cn } from 'cn'
import { useId, useState, type ReactNode } from 'react'

import { SectionHeading } from '@/components/layout/SectionHeading'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { TextLink, textLinkClass } from '@/components/ui/text-link'
import { apiPost, apiUpload } from '@/lib/api'
import { useLoginRedirect } from '@/lib/useLoginRedirect'

import { AdminLayout } from './AdminLayout'
import { BackLink } from './BackLink'
import {
  cell,
  errorMessage,
  headerCell,
  isUnauthorized,
  plural,
  rowClass,
} from './importHelpers'
import { Alert } from './importParts'

// The shapes returned by POST /api/admin/imports/guests/preview.
export type GuestRow = {
  row: number
  household: string
  first_name: string
  last_name: string
  nickname: string
  plus_ones: string
  maybe: string
}

type PlannedGuest = {
  first_name: string
  last_name: string
  nickname: string | null
  maybe: boolean
  status: 'new' | 'existing'
}

type PlannedHousehold = {
  id: number | null
  name: string
  status: 'new' | 'existing'
  plus_one_allowance: number
  note: string | null
  guests: PlannedGuest[]
}

export type ImportPlan = {
  households: PlannedHousehold[]
  flagged: { row: number; message: string }[]
  rows: GuestRow[]
  counts: {
    new_households: number
    existing_households: number
    new_guests: number // invited ones
    new_maybe_guests: number
    existing_guests: number
    flagged_rows: number
  }
}

const TEMPLATE_BASE = '/api/admin/imports/guests/template'

function guestName(guest: PlannedGuest) {
  const nickname = guest.nickname ? ` “${guest.nickname}”` : ''
  const maybe = guest.maybe ? ' (maybe)' : ''
  return `${guest.first_name}${nickname} ${guest.last_name}${maybe}`
}

type ConfirmResult = {
  households_created: number
  guests_created: number // invited ones
  maybe_guests_created: number
}

function PreviewTable({
  title,
  columns,
  children,
}: {
  title: string
  columns: string[]
  children: ReactNode
}) {
  const id = useId()
  return (
    <section className="mt-10">
      <h2 id={id} className="font-display text-2xl text-ink">
        {title}
      </h2>
      <div className="mt-4 overflow-x-auto">
        {/* On a phone the box scrolls instead of squeezing columns until short words split. */}
        <table
          aria-labelledby={id}
          className={cn(
            'w-full border-collapse bg-surface text-[15px]',
            columns.length > 2 && 'min-w-xl',
          )}
        >
          <thead>
            <tr className="border-b border-line">
              {columns.map((column) => (
                <th key={column} scope="col" className={headerCell}>
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
    </section>
  )
}

function Preview({
  plan,
  onConfirm,
  confirming,
  confirmError,
}: {
  plan: ImportPlan
  onConfirm: () => void
  confirming: boolean
  confirmError: unknown
}) {
  const { counts } = plan
  const toAdd = plan.households.filter((h) =>
    h.guests.some((g) => g.status === 'new'),
  )
  const alreadyThere = plan.households.filter(
    (h) =>
      h.status === 'existing' &&
      (h.note || h.guests.some((g) => g.status === 'existing')),
  )
  const nothingToAdd = counts.new_guests + counts.new_maybe_guests === 0

  return (
    <div className="mt-10">
      <ul
        aria-label="Summary"
        className="flex flex-wrap gap-x-6 gap-y-2 border-y border-line py-4 text-ink"
      >
        <li>
          {plural(counts.new_households, 'new household', 'new households')}
        </li>
        <li>{plural(counts.new_guests, 'new guest', 'new guests')}</li>
        {counts.new_maybe_guests > 0 && (
          <li>{counts.new_maybe_guests} maybe</li>
        )}
        {counts.existing_guests > 0 && (
          <li>
            {plural(
              counts.existing_guests,
              'guest already on the list',
              'guests already on the list',
            )}
          </li>
        )}
        {counts.flagged_rows > 0 && (
          <li>{plural(counts.flagged_rows, 'row to fix', 'rows to fix')}</li>
        )}
      </ul>

      {nothingToAdd && (
        <p className="mt-6 text-ink-muted">
          {plan.flagged.length > 0
            ? 'Nothing to add yet. Fix the rows below and upload the file again.'
            : 'Everything in this file is already on the list.'}
        </p>
      )}

      {toAdd.length > 0 && (
        <PreviewTable
          title="To add"
          columns={['Household', 'Status', 'Guests to add', 'Plus-ones']}
        >
          {toAdd.map((household) => (
            <tr key={household.name} className={rowClass}>
              <th scope="row" className={`${cell} text-left font-normal`}>
                {household.name}
              </th>
              <td className={cell}>
                {household.status === 'new'
                  ? 'New household'
                  : 'Adds to existing'}
              </td>
              <td className={cell}>
                <ul>
                  {household.guests
                    .filter((g) => g.status === 'new')
                    .map((guest) => (
                      <li key={guestName(guest)}>{guestName(guest)}</li>
                    ))}
                </ul>
              </td>
              <td className={cell}>{household.plus_one_allowance}</td>
            </tr>
          ))}
        </PreviewTable>
      )}

      {alreadyThere.length > 0 && (
        <PreviewTable
          title="Already on the list"
          columns={['Household', 'Guests already there', 'Note']}
        >
          {alreadyThere.map((household) => (
            <tr key={household.name} className={rowClass}>
              <th scope="row" className={`${cell} text-left font-normal`}>
                {household.name}
              </th>
              <td className={cell}>
                <ul>
                  {household.guests
                    .filter((g) => g.status === 'existing')
                    .map((guest) => (
                      <li key={guestName(guest)}>{guestName(guest)}</li>
                    ))}
                </ul>
              </td>
              <td className={`${cell} text-ink-muted`}>{household.note}</td>
            </tr>
          ))}
        </PreviewTable>
      )}

      {plan.flagged.length > 0 && (
        <PreviewTable title="Rows to fix" columns={['Row', 'Problem']}>
          {plan.flagged.map((flagged) => (
            <tr key={flagged.row} className={rowClass}>
              <th scope="row" className={`${cell} text-left font-normal`}>
                {flagged.row}
              </th>
              <td className={cell}>{flagged.message}</td>
            </tr>
          ))}
        </PreviewTable>
      )}

      {confirmError != null && !isUnauthorized(confirmError) && (
        <Alert>
          {errorMessage(confirmError, "Couldn't add the guests. Try again.")}
        </Alert>
      )}

      <div className="mt-10">
        <Button
          className="h-auto min-h-11 py-2 whitespace-normal"
          disabled={nothingToAdd}
          pending={confirming}
          pendingLabel="Importing…"
          onClick={onConfirm}
        >
          Add {plural(counts.new_households, 'household', 'households')}
          {counts.new_maybe_guests > 0 ? ',' : ' and'}{' '}
          {plural(counts.new_guests, 'guest', 'guests')}
          {counts.new_maybe_guests > 0 &&
            ` and ${counts.new_maybe_guests} maybe`}
        </Button>
      </div>
    </div>
  )
}

export function ImportGuestsPage() {
  const fileInputId = useId()
  const helpId = useId()
  const [file, setFile] = useState<File | null>(null)
  const preview = useMutation({
    mutationFn: (upload: File) =>
      apiUpload<ImportPlan>('/api/admin/imports/guests/preview', upload),
  })
  const queryClient = useQueryClient()
  const confirm = useMutation({
    mutationFn: (rows: GuestRow[]) =>
      apiPost<ConfirmResult>('/api/admin/imports/guests', { rows }),
    onSuccess: () => {
      preview.reset()
      void queryClient.invalidateQueries({ queryKey: ['admin', 'households'] })
      // Household pages already read hold the old details.
      void queryClient.invalidateQueries({
        queryKey: ['admin', 'household'],
        refetchType: 'all',
      })
    },
  })
  useLoginRedirect(preview.error ?? confirm.error)

  return (
    <AdminLayout nav>
      <BackLink />
      <SectionHeading
        level={1}
        className="mt-2 [&_h1]:text-[34px] md:[&_h1]:text-5xl"
      >
        Import guest list
      </SectionHeading>

      <p className="mt-6 max-w-[720px] text-ink">
        Fill in a template with one row per guest. Guests with the same
        household name become one household. Put &ldquo;yes&rdquo; in the Maybe
        column for anyone you haven&apos;t decided to invite. Uploading the same
        file again only adds what&apos;s new. Download the{' '}
        <a href={`${TEMPLATE_BASE}.csv`} download className={textLinkClass}>
          CSV template
        </a>{' '}
        or the{' '}
        <a href={`${TEMPLATE_BASE}.xlsx`} download className={textLinkClass}>
          Excel template
        </a>
        .
      </p>

      <form
        className="mt-8 flex max-w-[720px] flex-col gap-4 sm:flex-row sm:items-end"
        onSubmit={(event) => {
          event.preventDefault()
          if (!file || preview.isPending) return
          confirm.reset()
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
              confirm.reset()
            }}
          />
          <p id={helpId} className="text-sm text-ink-muted">
            CSV or XLSX, up to 1 MB and 1,000 rows.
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
          <p className="text-ink">
            Added{' '}
            {plural(confirm.data.households_created, 'household', 'households')}
            {confirm.data.maybe_guests_created > 0 ? ',' : ' and'}{' '}
            {plural(confirm.data.guests_created, 'guest', 'guests')}
            {confirm.data.maybe_guests_created > 0 &&
              ` and ${confirm.data.maybe_guests_created} maybe`}
            .
          </p>
          <p className="mt-2">
            <TextLink to="/admin">Back to households</TextLink>
          </p>
        </div>
      )}
      {preview.data && (
        <Preview
          plan={preview.data}
          onConfirm={() => confirm.mutate(preview.data.rows)}
          confirming={confirm.isPending}
          confirmError={confirm.error}
        />
      )}
    </AdminLayout>
  )
}
