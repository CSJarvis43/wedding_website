import { cn } from 'cn'

// "Charlie & Catie" in Bodoni Moda, with an italic ampersand (lilac-deep on the page,
// lilac-light on the fig footer).
export function Monogram({
  initials = ['Charlie', 'Catie'],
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
