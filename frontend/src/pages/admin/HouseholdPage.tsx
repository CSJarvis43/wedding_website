import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'

import { SectionHeading } from '@/components/layout/SectionHeading'
import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { TextButton, TextLink } from '@/components/ui/text-link'
import { ApiError, apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api'
import { formatPhone } from '@/lib/phone'
import { useLoginRedirect } from '@/lib/useLoginRedirect'

import { AdminLayout } from './AdminLayout'
import { BackLink } from './BackLink'
import { GuestForm } from './GuestForm'
import { HouseholdForm } from './HouseholdForm'
import { RemoveDialog } from './RemoveDialog'

type HouseholdDetail = {
  id: number
  display_name: string
  plus_one_allowance: number
  guests: {
    id: number
    first_name: string
    last_name: string
    nickname: string | null
    added_by_household: boolean
    email: string | null
    phone: string | null
  }[]
  address: {
    line1: string
    line2: string | null
    city: string
    state: string
    zip: string
  } | null
  address_submitted_at: string | null
  links: Record<string, string>
}

type Dialog =
  | { kind: 'household' }
  | { kind: 'add-guest' }
  | { kind: 'guest'; guest: HouseholdDetail['guests'][number] }
  | { kind: 'remove-household' }
  | { kind: 'remove-guest'; guest: HouseholdDetail['guests'][number] }

const COPY_FAILED = "Couldn't copy. Select the link and copy it."

// A read-only link with a button that copies it. The link stays visible, so when copying
// fails (no clipboard in an insecure context, or a refused write) it is selected for the
// person to copy by hand.
function CopyableLink({
  id,
  label,
  buttonLabel,
  link,
}: {
  id: string
  label: string
  buttonLabel: string
  link: string
}) {
  const input = useRef<HTMLInputElement>(null)
  // Always rendered, and emptied before each copy, so a repeat copy is announced again.
  const [status, setStatus] = useState('')

  async function copy() {
    setStatus('')
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard')
      await navigator.clipboard.writeText(link)
      setStatus('Copied')
    } catch {
      input.current?.select()
      setStatus(COPY_FAILED)
    }
  }

  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <div className="mt-2 flex flex-col items-start gap-3">
        <Input
          ref={input}
          id={id}
          readOnly
          value={link}
          className="h-11"
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button
          variant="secondary"
          className="min-h-11"
          onClick={() => void copy()}
        >
          {buttonLabel}
        </Button>
      </div>
      <p role="status" className="mt-2 min-h-5 text-ink-muted">
        {status}
      </p>
    </div>
  )
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

function NotFound() {
  return <p className="mt-8 text-ink">Household not found.</p>
}

export function HouseholdPage() {
  const { id = '' } = useParams()
  const validId = /^[1-9]\d*$/.test(id)
  const household = useQuery({
    queryKey: ['admin', 'household', id],
    queryFn: () => apiGet<HouseholdDetail>(`/api/admin/households/${id}`),
    enabled: validId,
  })
  useLoginRedirect(household.error)
  const notFound =
    !validId ||
    (household.error instanceof ApiError && household.error.status === 404)
  const data = household.data
  // Which dialog is open.
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const close = () => setDialog(null)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  // Where focus goes when a removed guest's buttons are gone.
  const guestsHeading = useRef<HTMLHeadingElement>(null)

  return (
    <AdminLayout nav>
      <BackLink />

      {notFound && <NotFound />}
      {!notFound && household.isPending && (
        <p className="mt-8 text-ink-muted">Loading…</p>
      )}
      {!notFound && household.isError && (
        <ErrorNote role="alert" className="mt-8">
          Couldn&apos;t load this household. Try again.
        </ErrorNote>
      )}

      {data && (
        <>
          <SectionHeading
            level={1}
            className="mt-2 break-words [&_h1]:text-[34px] md:[&_h1]:text-5xl"
          >
            {data.display_name}
          </SectionHeading>
          <div className="mt-3 flex flex-wrap gap-3">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setDialog({ kind: 'household' })}
            >
              Edit household
            </Button>
            <TextButton onClick={() => setDialog({ kind: 'remove-household' })}>
              Remove household
            </TextButton>
          </div>
          {dialog?.kind === 'household' && (
            <HouseholdForm
              title="Edit household"
              initial={data}
              save={({ display_name, plus_one_allowance }) =>
                apiPatch(`/api/admin/households/${data.id}`, {
                  display_name,
                  plus_one_allowance,
                })
              }
              onDone={close}
              onClose={close}
            />
          )}
          {dialog?.kind === 'remove-household' && (
            <RemoveDialog
              name={data.display_name}
              consequence="Their link stops working and they drop off the list. Any gifts they claimed stay marked as taken. You can restore them from the Removed page."
              remove={() => apiDelete(`/api/admin/households/${data.id}`)}
              stale={['households', 'removed']}
              onDone={() => {
                // Dropped, so a later visit doesn't show the removed household from cache.
                queryClient.removeQueries({
                  queryKey: ['admin', 'household', id],
                })
                void navigate('/admin')
              }}
              onClose={close}
            />
          )}
          {dialog?.kind === 'remove-guest' && (
            <RemoveDialog
              name={`${dialog.guest.first_name} ${dialog.guest.last_name}`}
              consequence="They drop off this household. You can restore them from the Removed page."
              remove={() =>
                apiDelete(
                  `/api/admin/households/${data.id}/guests/${dialog.guest.id}`,
                )
              }
              onDone={() => {
                close()
                // After the dialog has let go of focus.
                setTimeout(() => guestsHeading.current?.focus())
              }}
              onClose={close}
            />
          )}
          {dialog?.kind === 'add-guest' && (
            <GuestForm
              title="Add guest"
              save={(input) =>
                apiPost(`/api/admin/households/${data.id}/guests`, input)
              }
              onDone={close}
              onClose={close}
            />
          )}
          {dialog?.kind === 'guest' && (
            <GuestForm
              title="Edit guest"
              initial={dialog.guest}
              save={(input) =>
                apiPatch(
                  `/api/admin/households/${data.id}/guests/${dialog.guest.id}`,
                  input,
                )
              }
              onDone={close}
              onClose={close}
            />
          )}

          <div className="mt-8 grid gap-8 md:grid-cols-[3fr_2fr] md:gap-12">
            <section aria-labelledby="guests-heading" className="min-w-0">
              <h2
                id="guests-heading"
                ref={guestsHeading}
                tabIndex={-1}
                className="text-2xl"
              >
                Guests
              </h2>
              <ul className="mt-3 divide-y divide-line border-y border-line bg-surface">
                {data.guests.map((guest) => (
                  <li key={guest.id} className="px-4 py-3 break-words text-ink">
                    <span>
                      {guest.first_name} {guest.last_name}
                    </span>
                    {guest.nickname && (
                      <span className="text-ink-muted">
                        {' '}
                        (&ldquo;{guest.nickname}&rdquo;)
                      </span>
                    )}
                    {guest.added_by_household && (
                      <span className="text-ink-muted">
                        {' '}
                        · added by household
                      </span>
                    )}
                    {(guest.email || guest.phone) && (
                      <div className="flex flex-wrap gap-x-6 text-[15px] text-ink-muted">
                        {guest.email && (
                          // Encoded, because an address may hold "?", which would add
                          // mailto: parameters such as cc= and body=.
                          <TextLink
                            href={`mailto:${encodeURIComponent(guest.email)}`}
                            className="max-w-full break-all"
                          >
                            {guest.email}
                          </TextLink>
                        )}
                        {guest.phone && (
                          <TextLink href={`tel:${guest.phone}`}>
                            {formatPhone(guest.phone)}
                          </TextLink>
                        )}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-x-5">
                      <TextButton
                        aria-label={`Edit ${guest.first_name} ${guest.last_name}`}
                        onClick={() => setDialog({ kind: 'guest', guest })}
                      >
                        Edit
                      </TextButton>
                      <TextButton
                        aria-label={`Remove ${guest.first_name} ${guest.last_name}`}
                        onClick={() =>
                          setDialog({ kind: 'remove-guest', guest })
                        }
                      >
                        Remove
                      </TextButton>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-ink">
                Plus-ones allowed: {data.plus_one_allowance}
              </p>
              <Button
                variant="secondary"
                size="sm"
                className="mt-3"
                onClick={() => setDialog({ kind: 'add-guest' })}
              >
                Add guest
              </Button>
            </section>

            <div className="flex min-w-0 flex-col gap-8">
              <section aria-labelledby="address-heading">
                <h2 id="address-heading" className="text-2xl">
                  Address
                </h2>
                {data.address ? (
                  <address className="mt-3 break-words text-ink not-italic">
                    <div>{data.address.line1}</div>
                    {data.address.line2 && <div>{data.address.line2}</div>}
                    <div>
                      {data.address.city}, {data.address.state}{' '}
                      {data.address.zip}
                    </div>
                    {data.address_submitted_at && (
                      <div className="mt-2 text-ink-muted">
                        Submitted {formatDate(data.address_submitted_at)}
                      </div>
                    )}
                  </address>
                ) : (
                  <p className="mt-3 text-ink-muted">No address yet</p>
                )}
              </section>

              <section aria-labelledby="links-heading">
                <h2 id="links-heading" className="text-2xl">
                  Personal link
                </h2>
                <div className="mt-3">
                  <CopyableLink
                    id="address-link"
                    label="Address link"
                    buttonLabel="Copy address link"
                    link={data.links.address ?? ''}
                  />
                </div>
              </section>
            </div>
          </div>

          {/* #37: audit history panel goes here */}
        </>
      )}
    </AdminLayout>
  )
}
