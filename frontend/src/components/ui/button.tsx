import { Button as ButtonPrimitive } from '@base-ui/react/button'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from 'cn'

// Variants and sizes follow docs/design/STYLE_GUIDE.md, "Buttons".
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 border border-transparent text-[13px] font-semibold tracking-caps whitespace-nowrap uppercase transition-colors select-none disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // Primary: RSVP, Look up.
        default: 'bg-lilac text-ink hover:bg-lilac-hover',
        // Secondary: Plan your trip, Travel.
        secondary:
          'border-terracotta bg-transparent text-terracotta hover:border-terracotta-deep hover:bg-apricot-wash hover:text-terracotta-deep',
        // Final submit: "Send RSVP".
        submit: 'bg-fig text-bg hover:bg-fig-hover',
        // Inline text link look, for actions that read as links.
        link: 'px-0 normal-case tracking-normal text-terracotta underline hover:text-terracotta-deep',
      },
      size: {
        // 52px is the guide's minimum; 56px for the final submit.
        default: 'h-[52px] px-7',
        sm: 'h-11 px-5 text-xs',
        lg: 'h-14 px-12',
        icon: 'size-11 px-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)

function Button({
  className,
  variant = 'default',
  size = 'default',
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
