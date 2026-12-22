import { cn } from 'cn'
import type { ComponentProps } from 'react'
import { Link, type LinkProps } from 'react-router'

// A terracotta text link (docs/design/STYLE_GUIDE.md, "Links"). This is the look for a link
// inside a sentence.
const textLinkClass =
  'text-terracotta underline underline-offset-4 hover:text-terracotta-deep'

// A link or button that stands alone: 44px tall. In a table row marked `group/row`, it turns
// terracotta-deep when the row is hovered, since plain terracotta fails on the row's wash.
const standalone = cn(
  textLinkClass,
  'inline-flex min-h-11 items-center gap-2 group-hover/row:text-terracotta-deep',
)

type TextLinkProps =
  LinkProps | (ComponentProps<'a'> & { href: string; to?: never })

// `to` is a page in the app, `href` anything else (a store, a mailto: link, a file).
function TextLink({ className, ...props }: TextLinkProps) {
  const classes = cn(standalone, className)
  return props.to === undefined ? (
    <a className={classes} {...props} />
  ) : (
    <Link className={classes} {...props} />
  )
}

// The same look for an action that isn't navigation.
function TextButton({ className, ...props }: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      className={cn(
        standalone,
        'cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
        className,
      )}
      {...props}
    />
  )
}

export { TextButton, TextLink, textLinkClass }
