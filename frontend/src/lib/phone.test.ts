import { describe, expect, it } from 'vitest'

import { formatPhone } from './phone'

describe('formatPhone', () => {
  it('shows a +1 number in the US style', () => {
    expect(formatPhone('+12025550100')).toBe('(202) 555-0100')
  })

  it('returns any other number as stored', () => {
    expect(formatPhone('+442079460958')).toBe('+442079460958')
  })

  it('returns a malformed value as is, and never throws', () => {
    expect(formatPhone('')).toBe('')
    expect(formatPhone('12025550100')).toBe('12025550100')
    expect(formatPhone('+1202555010')).toBe('+1202555010')
    expect(formatPhone('+1 (202) 555-0100')).toBe('+1 (202) 555-0100')
  })
})
