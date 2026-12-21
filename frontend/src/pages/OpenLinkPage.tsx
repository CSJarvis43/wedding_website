import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CircleAlert } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useNavigate, useParams } from 'react-router'

import { Button } from '@/components/ui/button'
import { ApiError, apiPost } from '@/lib/api'
import { GUEST_PAGES } from '@/lib/guestPages'

// The dev API sleeps when idle (D21), so a cold start can take a while. Give up after this
// long and offer Try again, rather than showing "Opening…" forever.
const TIMEOUT_MS = 20_000

function openLink(token: string): Promise<void> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  return apiPost(
    '/api/household/session',
    { token },
    controller.signal,
  ).finally(() => clearTimeout(timer))
}

function failureMessage(error: unknown): string {
  if (
    error instanceof ApiError &&
    (error.status === 404 || error.status === 422)
  ) {
    return "We couldn't find that link. If you copied it, check that it's complete, or contact us."
  }
  if (error instanceof ApiError && error.status === 429) {
    return 'Too many tries. Wait a few minutes and try again.'
  }
  return 'Something went wrong opening your invitation. Please try again.'
}

function canRetry(error: unknown): boolean {
  return !(error instanceof ApiError && [404, 422, 429].includes(error.status))
}

// /h/:token and /h/:token/:page. Trades the token in the URL for the link cookie, then goes to
// the page, replacing this history entry so Back doesn't return to the token URL.
export function OpenLinkPage() {
  const { token = '', page } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const open = useMutation({
    mutationFn: () => openLink(token),
    onSuccess: async () => {
      // A new link opened in the same browser must not show the previous household. Cancel and
      // reset, not remove, so an in-flight or mounted household query can't keep the old one.
      await queryClient.cancelQueries({ queryKey: ['household'] })
      await queryClient.resetQueries({ queryKey: ['household'] })
      const target =
        page !== undefined && GUEST_PAGES.includes(page)
          ? `/${page}`
          : '/welcome'
      navigate(target, { replace: true })
    },
  })
  // React StrictMode runs effects twice in development. Post once.
  const started = useRef(false)
  const { mutate } = open
  useEffect(() => {
    if (started.current) return
    started.current = true
    mutate()
  }, [mutate])

  return (
    <main className="mx-auto flex min-h-svh max-w-prose flex-col justify-center gap-6 px-4 py-12 min-[480px]:px-6">
      {open.isError ? (
        <>
          <p
            role="alert"
            className="flex items-start gap-2 border-l-2 border-fig pl-3 text-ink"
          >
            <CircleAlert aria-hidden="true" className="mt-1 size-4 shrink-0" />
            {failureMessage(open.error)}
          </p>
          {canRetry(open.error) && (
            <div>
              <Button onClick={() => open.mutate()}>Try again</Button>
            </div>
          )}
        </>
      ) : (
        <p role="status" className="text-ink-muted">
          Opening your invitation…
        </p>
      )}
    </main>
  )
}
