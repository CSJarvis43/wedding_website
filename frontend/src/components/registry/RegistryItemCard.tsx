import { cn } from 'cn'
import { Check, Gift } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { TextButton, TextLink } from '@/components/ui/text-link'
import { formatPrice, isWebLink, type RegistryItem } from '@/lib/registry'

// One gift on the public registry: a white card with a hairline, and the whole picture in a
// 4:3 box. `mine` is how many of it the signed-in household has claimed.
export function RegistryItemCard({
  item,
  mine = 0,
  onClaim,
  onUndo,
}: {
  item: RegistryItem
  mine?: number
  // Left out when nobody is signed in.
  onClaim?: () => void
  onUndo?: () => void
}) {
  const [imageFailed, setImageFailed] = useState(false)
  const left = Math.max(0, item.desired - item.claimed)
  const showImage = item.image_url !== null && !imageFailed

  return (
    <Card size="sm" className="gap-0 py-0">
      <div className="flex flex-1 flex-col gap-3 p-(--card-spacing) wrap-anywhere">
        {/* `data-focus` names are where the page puts focus after a dialog. */}
        <h2
          tabIndex={-1}
          data-focus={`gift-${item.id}`}
          className="font-display text-2xl leading-snug"
        >
          {item.name}
        </h2>
        {(item.price_cents !== null || (item.desired > 1 && left > 0)) && (
          <p className="flex flex-wrap gap-x-3 text-ink-muted">
            {item.price_cents !== null && (
              <span className="font-medium text-ink">
                {formatPrice(item.price_cents)}
              </span>
            )}
            {item.desired > 1 && left > 0 && (
              <span>
                {left} of {item.desired} still needed
              </span>
            )}
          </p>
        )}
        {item.note ? <p className="text-ink-muted">{item.note}</p> : null}
        <div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-2">
          {onClaim && left > 0 ? (
            <Button size="sm" data-focus={`claim-${item.id}`} onClick={onClaim}>
              {mine > 0 ? 'Get another' : "I'll get this"}
            </Button>
          ) : null}
          {onUndo && mine > 0 ? (
            <TextButton
              data-focus={`undo-${item.id}`}
              className="min-w-11 justify-center"
              onClick={onUndo}
            >
              Undo
            </TextButton>
          ) : null}
          {isWebLink(item.store_url) ? (
            <TextLink
              href={item.store_url}
              target="_blank"
              rel="noopener noreferrer"
            >
              View at store
            </TextLink>
          ) : null}
        </div>
      </div>
      {/* Shown first, but after the name in the DOM, so a screen reader hears "Purchased" as
          part of this gift. The picture is positioned, so a square or tall one can't stretch
          the box. */}
      <div className="relative order-first aspect-[4/3] w-full border-b border-line">
        {showImage ? (
          // Decorative: the name is right beside it.
          <img
            src={item.image_url ?? undefined}
            alt=""
            loading="lazy"
            onError={() => setImageFailed(true)}
            className="absolute inset-0 size-full object-contain"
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
        {(mine > 0 || left === 0) && (
          <p
            className={cn(
              'absolute bottom-0 left-0 inline-flex items-center gap-2 px-3 py-2 text-xs font-medium tracking-caps text-ink uppercase',
              mine > 0 ? 'bg-lilac' : 'bg-sage-wash',
            )}
          >
            <Check aria-hidden="true" className="size-4" />
            {mine > 0 ? `Yours (${mine})` : 'Purchased'}
          </p>
        )}
      </div>
    </Card>
  )
}
