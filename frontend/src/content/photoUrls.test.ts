import { describe, expect, it } from 'vitest'

import {
  parsePhotoBaseUrl,
  requirePhotoBaseUrl,
  toCollagePhotos,
} from './photoUrls'

const BASE = 'https://photos.example.com'
const KEYS = ['collage/a.webp', 'collage/b.webp']

const MALFORMED = [
  ['a trailing slash', `${BASE}/`],
  ['a path', `${BASE}/photos`],
  ['a query', `${BASE}?v=1`],
  ['another protocol', 'ftp://photos.example.com'],
  ['credentials', 'https://user:pass@photos.example.com'],
  ['a bare host name', 'photos.example.com'],
]

describe('parsePhotoBaseUrl', () => {
  it.each([BASE, 'http://localhost:3000'])('accepts %s', (origin) => {
    expect(parsePhotoBaseUrl(origin)).toBe(origin)
  })

  it.each(['none', '', undefined])('reads %j as no photo host', (value) => {
    expect(parsePhotoBaseUrl(value)).toBeNull()
  })

  it.each(MALFORMED)('rejects %s, naming the setting', (_, value) => {
    expect(() => parsePhotoBaseUrl(value)).toThrow('VITE_PHOTO_BASE_URL')
  })
})

describe('requirePhotoBaseUrl', () => {
  it.each(['', undefined])('rejects %j, naming the setting', (value) => {
    expect(() => requirePhotoBaseUrl(value)).toThrow('VITE_PHOTO_BASE_URL')
  })

  it.each(['none', BASE])('accepts %s', (value) => {
    expect(() => requirePhotoBaseUrl(value)).not.toThrow()
  })

  it.each(MALFORMED)('rejects %s', (_, value) => {
    expect(() => requirePhotoBaseUrl(value)).toThrow('VITE_PHOTO_BASE_URL')
  })
})

describe('toCollagePhotos', () => {
  it('joins each key to the base URL, in list order', () => {
    expect(toCollagePhotos(KEYS, BASE)).toEqual([
      { src: `${BASE}/collage/a.webp` },
      { src: `${BASE}/collage/b.webp` },
    ])
  })

  it('has no photos for an empty list', () => {
    expect(toCollagePhotos([], BASE)).toEqual([])
  })

  it('has no photos without a photo host', () => {
    expect(toCollagePhotos(KEYS, null)).toEqual([])
  })
})
