// Collage photo URLs (decision D29). No imports, so that both the app and
// vite.config.ts can use this file.

const SETTING = 'VITE_PHOTO_BASE_URL'

function malformed(): Error {
  return new Error(
    `${SETTING} must be "none" or an http(s) origin with no path or trailing ` +
      'slash, like https://photos.example.com',
  )
}

// The origin photos are served from, or null for no photos ("none" or unset).
export function parsePhotoBaseUrl(value: string | undefined): string | null {
  if (!value || value === 'none') return null

  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw malformed()
  }
  // `origin` drops paths, queries, fragments and credentials, so any of those
  // (or a trailing slash) makes it differ from what was typed.
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== value) {
    throw malformed()
  }
  return value
}

// For builds, where a forgotten setting must not ship a site with no photos.
export function requirePhotoBaseUrl(value: string | undefined): void {
  if (!value) {
    throw new Error(
      `${SETTING} is not set. Use "none" or the origin the photos are served from.`,
    )
  }
  parsePhotoBaseUrl(value)
}

export function toCollagePhotos(
  keys: string[],
  baseUrl: string | null,
): { src: string }[] {
  if (baseUrl === null) return []
  return keys.map((key) => ({ src: `${baseUrl}/${key}` }))
}
