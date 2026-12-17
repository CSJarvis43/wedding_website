import * as React from 'react'
import { cn } from 'cn'

// `tone` picks the card's wash: Travel on sage, Registry on lilac, Questions
// on apricot. `surface` is a plain white card with a hairline border.
const tones = {
  surface: 'border border-line bg-card',
  sage: 'bg-sage-wash',
  lilac: 'bg-lilac-wash',
  apricot: 'bg-apricot-wash',
} as const

type CardTone = keyof typeof tones

function Card({
  className,
  size = 'default',
  tone = 'surface',
  ...props
}: React.ComponentProps<'div'> & {
  size?: 'default' | 'sm'
  tone?: CardTone
}) {
  return (
    <div
      data-slot="card"
      data-size={size}
      data-tone={tone}
      className={cn(
        'group/card flex min-h-[180px] flex-col gap-(--card-spacing) overflow-hidden py-(--card-spacing) text-ink [--card-spacing:--spacing(8)] data-[size=sm]:min-h-0 data-[size=sm]:[--card-spacing:--spacing(4)]',
        tones[tone],
        className,
      )}
      {...props}
    />
  )
}

function CardHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        'grid auto-rows-min items-start gap-2 px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto]',
        className,
      )}
      {...props}
    />
  )
}

// H3 / card title: Bodoni Moda 24px, 30px from md up.
function CardTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-title"
      className={cn(
        'font-display text-2xl leading-snug text-ink md:text-[30px]',
        className,
      )}
      {...props}
    />
  )
}

// Help text. On the apricot wash it must use ink-muted-warm for contrast.
function CardDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-description"
      className={cn(
        'text-[15px] text-ink-muted group-data-[tone=apricot]/card:text-ink-muted-warm',
        className,
      )}
      {...props}
    />
  )
}

function CardAction({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-action"
      className={cn(
        'col-start-2 row-span-2 row-start-1 self-start justify-self-end',
        className,
      )}
      {...props}
    />
  )
}

function CardContent({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-content"
      className={cn('px-(--card-spacing)', className)}
      {...props}
    />
  )
}

function CardFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-footer"
      className={cn(
        'flex items-center border-t border-line p-(--card-spacing)',
        className,
      )}
      {...props}
    />
  )
}

export {
  Card,
  CardHeader,
  CardFooter,
  CardTitle,
  CardAction,
  CardDescription,
  CardContent,
}
