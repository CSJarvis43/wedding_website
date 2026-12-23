import type { FormEvent, ReactNode, RefObject } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { ErrorNote } from '@/components/ui/error-note'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { TextButton } from '@/components/ui/text-link'

// A dialog holding one form. It can't be closed while it saves, since the request can't be
// recalled.
export function FormDialog({
  title,
  submitLabel,
  pendingLabel,
  pending,
  error,
  onSubmit,
  onClose,
  finalFocus,
  children,
}: {
  title: string
  submitLabel: string
  // Shown with the spinner. "Saving…" if left out.
  pendingLabel?: string
  pending: boolean
  error: string | null
  onSubmit: () => void
  onClose: () => void
  finalFocus?: RefObject<HTMLElement | null>
  children?: ReactNode
}) {
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!pending) onSubmit()
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose()
      }}
    >
      <DialogContent finalFocus={finalFocus}>
        <DialogTitle>{title}</DialogTitle>
        <form noValidate onSubmit={submit} className="flex flex-col gap-5">
          {children}
          {error && <ErrorNote role="alert">{error}</ErrorNote>}
          <div className="flex flex-wrap items-center gap-5">
            <Button
              type="submit"
              size="sm"
              pending={pending}
              pendingLabel={pendingLabel}
            >
              {submitLabel}
            </Button>
            <TextButton
              aria-disabled={pending}
              onClick={() => {
                if (!pending) onClose()
              }}
            >
              Cancel
            </TextButton>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function TextField({
  id,
  label,
  value,
  onChange,
  error,
  type = 'text',
  held = false,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  error?: string
  type?: string
  // A save is out: refuses edits, which would be thrown away, but keeps focus.
  held?: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type={type}
        // These are other people's details, not the admin's own.
        autoComplete="off"
        value={value}
        readOnly={held}
        aria-disabled={held || undefined}
        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && (
        <ErrorNote id={`${id}-error`} role="alert">
          {error}
        </ErrorNote>
      )}
    </div>
  )
}
