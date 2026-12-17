import { Monogram } from './Monogram'

// The one dark band on the site: fig background, bg-colored text.
export function SiteFooter({
  date,
  location,
  initials,
}: {
  date: string
  location: string
  initials?: [string, string]
}) {
  return (
    <footer className="bg-fig text-bg [&_:focus-visible]:outline-lilac-light">
      <div className="mx-auto flex max-w-content flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-8 min-[480px]:px-6">
        <Monogram
          initials={initials}
          ampClassName="text-lilac-light"
          className="text-2xl"
        />
        <p className="text-xs font-medium tracking-caps uppercase">
          {date} · {location}
        </p>
      </div>
    </footer>
  )
}
