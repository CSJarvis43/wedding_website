import { afterEach, describe, expect, it, vi } from 'vitest'

import { stubFetch } from '../test/stubFetch'
import {
  centsToDollars,
  createItem,
  deleteItem,
  dollarsToCents,
  formatPrice,
  getAdminItems,
  saveOrder,
  updateItem,
  validateItem,
  type ItemFields,
} from './registry'

afterEach(() => {
  vi.unstubAllGlobals()
})

const input = {
  name: 'Dutch oven',
  note: null,
  price_cents: 35000,
  store_url: 'https://store.example.com/dutch-oven',
  image_url: null,
  desired: 4,
}

describe('admin registry requests', () => {
  it('getAdminItems reads the admin list', async () => {
    const list = {
      revealed: false,
      reveal_at: '2099-01-01T00:00:00Z',
      items: [],
    }
    const fetchMock = stubFetch({
      '/api/admin/registry/items': () => Response.json(list),
    })

    await expect(getAdminItems()).resolves.toEqual(list)
    expect(fetchMock.mock.calls[0][1]?.method).toBeUndefined()
  })

  it('createItem posts the item', async () => {
    const fetchMock = stubFetch({
      '/api/admin/registry/items': () => Response.json({}, { status: 201 }),
    })

    await createItem(input, [])

    const init = fetchMock.mock.calls[0][1]
    expect(init?.method).toBe('POST')
    expect(JSON.parse(init?.body as string)).toEqual(input)
  })

  it('updateItem patches one item', async () => {
    const fetchMock = stubFetch({
      '/api/admin/registry/items/3': () => Response.json({}),
    })

    await updateItem(3, { name: 'Stand mixer' })

    const init = fetchMock.mock.calls[0][1]
    expect(init?.method).toBe('PATCH')
    expect(JSON.parse(init?.body as string)).toEqual({ name: 'Stand mixer' })
  })

  it('deleteItem deletes one item', async () => {
    const fetchMock = stubFetch({
      '/api/admin/registry/items/3': () => new Response(null, { status: 204 }),
    })

    await deleteItem(3)

    expect(fetchMock.mock.calls[0][1]?.method).toBe('DELETE')
  })

  it('saveOrder puts the ids in order', async () => {
    const fetchMock = stubFetch({
      '/api/admin/registry/order': () => new Response(null, { status: 204 }),
    })

    await saveOrder([2, 1])

    const init = fetchMock.mock.calls[0][1]
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(init?.body as string)).toEqual({ ids: [2, 1] })
  })
})

describe('dollarsToCents', () => {
  it.each([
    ['350', 35000],
    ['350.5', 35050],
    ['19.99', 1999],
    ['1,200.00', 120000],
    [' 350 ', 35000],
    ['0', 0],
  ])('reads %j as %i cents', (text, cents) => {
    expect(dollarsToCents(text)).toBe(cents)
  })

  it.each(['', '   '])('reads %j as no price', (text) => {
    expect(dollarsToCents(text)).toBeNull()
  })

  it.each(['abc', '-1', '1.234', '1,2', '1e3', '99999999999'])(
    'rejects %j',
    (text) => {
      expect(dollarsToCents(text)).toBeUndefined()
    },
  )
})

describe('centsToDollars', () => {
  it('shows cents as a plain dollar amount for the price field', () => {
    expect(centsToDollars(35000)).toBe('350.00')
    expect(centsToDollars(1999)).toBe('19.99')
    expect(centsToDollars(null)).toBe('')
  })
})

describe('validateItem', () => {
  const valid: ItemFields = {
    name: 'Dutch oven',
    note: '',
    price: '',
    store_url: 'https://store.example.com/dutch-oven',
    image_url: '',
    desired: '4',
  }

  it('has no errors for a valid item', () => {
    expect(validateItem(valid)).toEqual({})
    expect(
      validateItem({
        ...valid,
        price: '350',
        image_url: 'http://img.example.com/dutch-oven.jpg',
        desired: '1000',
      }),
    ).toEqual({})
  })

  it.each([
    ['name', '   ', 'Enter a name.'],
    ['store_url', '', 'Enter a link starting with http:// or https://.'],
    ['store_url', 'ftp://x', 'Enter a link starting with http:// or https://.'],
    [
      'image_url',
      'javascript:alert(1)',
      'Use a link starting with http:// or https://.',
    ],
    ['desired', '0', 'Enter a whole number from 1 to 1000.'],
    ['desired', '1.5', 'Enter a whole number from 1 to 1000.'],
    ['desired', '', 'Enter a whole number from 1 to 1000.'],
    ['desired', '1001', 'Enter a whole number from 1 to 1000.'],
    ['price', 'abc', 'Enter a price in dollars, such as 350.00.'],
  ])('flags %s %j', (field, value, message) => {
    expect(validateItem({ ...valid, [field]: value })).toEqual({
      [field]: message,
    })
  })
})

describe('formatPrice', () => {
  it('shows whole cents as US dollars', () => {
    expect(formatPrice(35000)).toBe('$350.00')
    expect(formatPrice(0)).toBe('$0.00')
    expect(formatPrice(1999)).toBe('$19.99')
  })
})
