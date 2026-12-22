import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import { cn } from 'cn'
import { X } from 'lucide-react'

// A dialog on Base UI (docs/design/STYLE_GUIDE.md, "Dialog"). Base UI traps focus, closes on
// Escape and returns focus to the trigger. The only motion is the backdrop's fade.
const Dialog = DialogPrimitive.Root
const DialogTrigger = DialogPrimitive.Trigger

// `ref`, `initialFocus` and `finalFocus` go to the popup.
function DialogContent({
  className,
  children,
  ...props
}: DialogPrimitive.Popup.Props) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop
        data-slot="dialog-backdrop"
        className="fixed inset-0 z-50 bg-bg/85 transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none"
      />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={cn(
          'fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[480px] -translate-x-1/2 -translate-y-1/2 flex-col gap-5 overflow-y-auto border border-field-border bg-bg p-6 wrap-anywhere text-ink min-[480px]:p-8',
          className,
        )}
        {...props}
      >
        {children}
        {/* Last in the DOM, so it isn't the first thing a screen reader or Tab reaches. */}
        <DialogPrimitive.Close
          aria-label="Close"
          className="absolute top-1 right-1 inline-flex size-11 cursor-pointer items-center justify-center text-ink hover:bg-lilac-wash min-[480px]:top-2 min-[480px]:right-2"
        >
          <X aria-hidden="true" className="size-5" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  )
}

// Overrides the global h2 size. The right padding keeps it clear of the close button.
function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        'pr-8 font-display text-2xl leading-snug text-ink md:text-[30px]',
        className,
      )}
      {...props}
    />
  )
}

export { Dialog, DialogContent, DialogTitle, DialogTrigger }
