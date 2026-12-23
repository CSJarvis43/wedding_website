import type { CollagePhoto } from '@/components/layout/collage'

import keys from './collagePhotos.json'
import { parsePhotoBaseUrl, toCollagePhotos } from './photoUrls'

// The couple's photos for the guest layout's side panes (decision D29): the
// object keys in collagePhotos.json, served from VITE_PHOTO_BASE_URL. The panes
// stay hidden while the list is empty or the setting is "none". Photos are
// never committed to this repo.
export const collagePhotos: CollagePhoto[] = toCollagePhotos(
  keys as string[],
  parsePhotoBaseUrl(import.meta.env.VITE_PHOTO_BASE_URL),
)
