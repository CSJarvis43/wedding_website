import { cn } from 'cn'

// "A & B" in Bodoni Moda, with an italic ampersand (lilac-deep on the page,
// lilac-light on the fig footer). Placeholders until the real initials land.
export function Monogram({
  initials = ['A', 'B'],
  ampClassName = 'text-lilac-deep',
  className,
}: {
  initials?: [string, string]
  ampClassName?: string
  className?: string
}) {
  return (
    <span className={cn('font-display', className)}>
      {initials[0]} <em className={cn('italic', ampClassName)}>&amp;</em>{' '}
      {initials[1]}
    </span>
  )
}
