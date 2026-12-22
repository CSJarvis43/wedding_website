import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { EMPTY } from '@/lib/addressForm'

import { AddressFieldset } from './AddressFieldset'

const LABELS = [
  ['Street address', 'address-line1'],
  [/Apartment, suite or unit/, 'address-line2'],
  ['City', 'address-level2'],
  ['State', 'address-level1'],
  ['ZIP code', 'postal-code'],
] as const

const show = (props: { autofill?: boolean }) =>
  render(
    <AddressFieldset
      values={EMPTY}
      errors={{}}
      onChange={() => {}}
      {...props}
    />,
  )

describe('AddressFieldset', () => {
  it('keeps the autofill hints by default', () => {
    show({})

    for (const [label, hint] of LABELS) {
      expect(screen.getByLabelText(label)).toHaveAttribute('autocomplete', hint)
    }
  })

  it('turns autofill off for every field when asked', () => {
    show({ autofill: false })

    for (const [label] of LABELS) {
      expect(screen.getByLabelText(label)).toHaveAttribute(
        'autocomplete',
        'off',
      )
    }
  })
})
