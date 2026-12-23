import { afterEach, describe, expect, it, vi } from 'vitest'

import keys from './collagePhotos.json'

const KEY = 'collage/0123456789abcdef.webp'

// The list is built when the module loads, so load it fresh each time.
async function loadPhotos(baseUrl: string) {
  vi.stubEnv('VITE_PHOTO_BASE_URL', baseUrl)
  vi.doMock('./collagePhotos.json', () => ({ default: [KEY] }))
  vi.resetModules()
  return (await import('./collagePhotos')).collagePhotos
}

afterEach(() => {
  vi.doUnmock('./collagePhotos.json')
  vi.unstubAllEnvs()
})

describe('collagePhotos', () => {
  it('builds each photo URL from the list and the base URL', async () => {
    expect(await loadPhotos('https://photos.example.com')).toEqual([
      { src: `https://photos.example.com/${KEY}` },
    ])
  })

  it('has no photos when the base URL is none', async () => {
    expect(await loadPhotos('none')).toEqual([])
  })
})

// The list is committed to a public repo: names made from the file's contents,
// never an original file name.
describe('collagePhotos.json', () => {
  it('holds only hashed object keys', () => {
    for (const key of keys as string[]) {
      expect(key).toMatch(/^collage\/[0-9a-f]{16}\.webp$/)
    }
  })

  it('lists no key twice', () => {
    expect(new Set(keys).size).toBe(keys.length)
  })
})
