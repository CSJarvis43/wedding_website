import { Check, Gift } from 'lucide-react'
import { useState } from 'react'

import { Card } from '@/components/ui/card'
import { formatPrice, type RegistryItem } from '@/lib/registry'

// One gift on the public registry. Lilac wash, per the style guide's registry card.
export function RegistryItemCard({ item }: { item: RegistryItem }) {
  const [imageFailed, setImageFailed] = useState(false)
  const left = Math.max(0, item.desired - item.claimed)
  const showImage = item.image_url !== null && !imageFailed

  return (
    <Card tone="lilac" size="sm" className="gap-0 py-0">
      <div className="relative aspect-[4/3] w-full">
        {showImage ? (
          // Decorative: the name is right beside it.
          <img
            src={item.image_url ?? undefined}
            alt=""
            loading="lazy"
            onError={() => setImageFailed(true)}
            className="size-full object-cover"
          />
        ) : (
          <div
            role="img"
            aria-label="No picture"
            className="flex size-full flex-col items-center justify-center gap-2 bg-sage-wash text-[11px] font-medium tracking-caps text-ink-muted uppercase"
          >
            <Gift aria-hidden="true" className="size-6" />
            No picture
          </div>
        )}
        {left === 0 && (
          <p className="absolute bottom-0 left-0 inline-flex items-center gap-2 bg-sage-wash px-3 py-2 text-xs font-medium tracking-caps text-ink uppercase">
            <Check aria-hidden="true" className="size-4" />
            Purchased
          </p>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-3 p-(--card-spacing)">
        <h2 className="font-display text-2xl leading-snug">{item.name}</h2>
        {item.note ? <p className="text-ink-muted">{item.note}</p> : null}
        {item.price_cents !== null ? (
          <p className="font-display text-xl">
            {formatPrice(item.price_cents)}
          </p>
        ) : null}
        {item.desired > 1 && left > 0 && (
          <p className="text-ink-muted">
            {left} of {item.desired} still needed
          </p>
        )}
        {/* #81: the claim action goes here. Purchased items will need a disabled control. */}
        {/^https?:\/\//.test(item.store_url) ? (
          <a
            href={item.store_url}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-auto inline-flex min-h-11 items-center self-start text-lilac-deep underline underline-offset-4"
          >
            View at store
          </a>
        ) : null}
      </div>
    </Card>
  )
}
