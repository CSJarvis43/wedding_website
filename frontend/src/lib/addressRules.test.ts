import { describe, expect, it } from 'vitest'

import { validateAddress } from './addressRules'
import { US_STATE_CODES } from './usStates'

const VALID = {
  line1: '123 Example St',
  line2: 'Apt 4',
  city: 'Anytown',
  state: 'CO',
  zip: '80513',
}

// The same cases as backend/tests/test_addresses.py, so the browser and the server agree.
function check(changes: Partial<typeof VALID>) {
  return validateAddress({ ...VALID, ...changes })
}

function failing(changes: Partial<typeof VALID>): string[] {
  const { errors } = check(changes)
  return Object.keys(errors)
}

describe('validateAddress', () => {
  it('accepts a valid address as given', () => {
    const result = check({})
    expect(result.errors).toEqual({})
    expect(result.address).toEqual(VALID)
  })

  it('trims every field and upper-cases the state', () => {
    const result = validateAddress({
      line1: '  123 Example St ',
      line2: ' Apt 4 ',
      city: ' Anytown ',
      state: ' co ',
      zip: ' 80513 ',
    })
    expect(result.address).toEqual(VALID)
  })

  it('turns a blank line 2 into an empty string', () => {
    expect(check({ line2: '   ' }).address?.line2).toBe('')
  })

  it.each(['PR', 'GU', 'DC', 'AA', 'AE', 'AP'])('accepts %s', (state) => {
    expect(failing({ state })).toEqual([])
  })

  it.each(['80513', '80513-1234'])('accepts the ZIP %s', (zip) => {
    expect(failing({ zip })).toEqual([])
  })

  it.each(['8051', '805131234', '80513-12', '8051a', '', '   '])(
    'rejects the ZIP "%s"',
    (zip) => {
      expect(failing({ zip })).toEqual(['zip'])
    },
  )

  it.each(['line1', 'city', 'state'] as const)(
    'rejects a blank %s',
    (field) => {
      expect(failing({ [field]: '' })).toEqual([field])
      expect(failing({ [field]: '   ' })).toEqual([field])
    },
  )

  it('rejects an unknown state', () => {
    expect(failing({ state: 'XX' })).toEqual(['state'])
  })

  it.each([
    ['line1', 100],
    ['line2', 100],
    ['city', 60],
  ] as const)('limits %s to %i characters', (field, limit) => {
    expect(failing({ [field]: 'a'.repeat(limit) })).toEqual([])
    expect(failing({ [field]: 'a'.repeat(limit + 1) })).toEqual([field])
  })

  it('counts characters, not UTF-16 units', () => {
    expect(failing({ line1: '😀'.repeat(100) })).toEqual([])
    expect(failing({ line1: '😀'.repeat(101) })).toEqual(['line1'])
  })

  it('normalizes to NFC before counting and returning', () => {
    const result = check({ city: 'Sa\u0303o Paulo' })
    expect(result.address?.city).toBe('S\u00e3o Paulo')
  })

  it.each(['line1', 'line2', 'city'] as const)(
    'rejects hidden characters in %s',
    (field) => {
      for (const bad of [
        '12\t3 Main',
        '12\n3 Main',
        '123\u0000Main',
        '123\u200bMain',
        '123\u2028Main',
        '1\ue0003',
      ]) {
        expect(failing({ [field]: bad })).toEqual([field])
      }
    },
  )

  it.each(['123 Example St #4B', "1 O'Brien St", 'Ünter den Linden 5'])(
    'accepts ordinary punctuation and accents in "%s"',
    (line1) => {
      expect(failing({ line1 })).toEqual([])
    },
  )

  it('gives a message for each failing field, and no address', () => {
    const result = validateAddress({
      line1: '',
      line2: '',
      city: '',
      state: '',
      zip: '',
    })
    expect(result.address).toBeNull()
    expect(Object.keys(result.errors)).toEqual([
      'line1',
      'city',
      'state',
      'zip',
    ])
    for (const message of Object.values(result.errors)) {
      expect(message).toMatch(/\S/)
    }
  })
})

describe('US_STATE_CODES', () => {
  it('is the same list as backend/src/wedding/models/us_states.py', () => {
    // Copied from US_STATE_CODES in us_states.py. Change both together.
    const python = [
      ...'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD'.split(
        ' ',
      ),
      ...'MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC'.split(
        ' ',
      ),
      ...'SD TN TX UT VT VA WA WV WI WY'.split(' '),
      'DC',
      ...'AS GU MP PR VI UM'.split(' '),
      ...'AA AE AP'.split(' '),
    ]
    expect(python).toHaveLength(60)
    expect([...US_STATE_CODES].sort()).toEqual([...python].sort())
  })
})
