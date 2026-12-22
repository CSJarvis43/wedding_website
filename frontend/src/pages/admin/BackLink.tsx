import { ArrowLeft } from 'lucide-react'

import { TextLink } from '@/components/ui/text-link'

// Back to the households list, above the title of the pages reached from it.
export function BackLink() {
  return (
    <TextLink to="/admin">
      <ArrowLeft aria-hidden="true" className="size-4" />
      Households
    </TextLink>
  )
}
