// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'

import config from '../vite.config.ts'

// Stubbed values beat any .env file, so this doesn't depend on a developer's.
function load(command: 'build' | 'serve', baseUrl: string) {
  vi.stubEnv('VITE_PHOTO_BASE_URL', baseUrl)
  return () => config({ command, mode: 'production' })
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('vite config and VITE_PHOTO_BASE_URL', () => {
  it.each(['', 'https://photos.example.com/'])(
    'fails a build when it is %j',
    (value) => {
      expect(load('build', value)).toThrow('VITE_PHOTO_BASE_URL')
    },
  )

  it.each(['none', 'https://photos.example.com'])('builds with %s', (value) => {
    expect(load('build', value)).not.toThrow()
  })

  it('lets the dev server start without it', () => {
    expect(load('serve', '')).not.toThrow()
  })

  it('shows tests no photos, whatever the shell exports', () => {
    const { test } = config({ command: 'serve', mode: 'test' })
    expect(test?.env).toEqual({ VITE_PHOTO_BASE_URL: 'none' })
  })

  it('reads no .env file in tests', () => {
    expect(config({ command: 'serve', mode: 'test' }).envDir).toBe(false)
  })
})
