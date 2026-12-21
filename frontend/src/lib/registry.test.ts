import { describe, expect, it } from 'vitest'

import { formatPrice } from './registry'

describe('formatPrice', () => {
  it('shows whole cents as US dollars', () => {
    expect(formatPrice(35000)).toBe('$350.00')
    expect(formatPrice(0)).toBe('$0.00')
    expect(formatPrice(1999)).toBe('$19.99')
  })
})
