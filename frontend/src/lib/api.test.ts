import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ApiError,
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  apiPut,
  apiUpload,
} from './api'

function stubFetch(response: Response) {
  const fetchMock = vi.fn().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('api', () => {
  it('apiGet returns the parsed JSON body', async () => {
    const fetchMock = stubFetch(Response.json({ email: 'admin@example.com' }))

    await expect(apiGet('/api/admin/me')).resolves.toEqual({
      email: 'admin@example.com',
    })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/me',
      expect.objectContaining({ credentials: 'same-origin' }),
    )
  })

  it('apiPost sends a JSON body and resolves on 204', async () => {
    const fetchMock = stubFetch(new Response(null, { status: 204 }))

    await expect(
      apiPost('/api/admin/login', { email: 'admin@example.com' }),
    ).resolves.toBeUndefined()
    const [, init] = fetchMock.mock.calls[0]
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(init.body)).toEqual({ email: 'admin@example.com' })
  })

  it('throws an ApiError with the status on a non-2xx response', async () => {
    stubFetch(Response.json({ detail: 'Not logged in' }, { status: 401 }))

    const error = await apiGet('/api/admin/me').catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(401)
  })

  it("keeps the server's detail message on an ApiError", async () => {
    stubFetch(
      Response.json({ detail: 'Missing columns: Last name.' }, { status: 422 }),
    )

    const error = await apiGet('/api/x').catch((e: unknown) => e)

    expect((error as ApiError).detail).toBe('Missing columns: Last name.')
  })

  it('leaves detail undefined when the error body is not a JSON message', async () => {
    stubFetch(new Response('Bad gateway', { status: 502 }))

    const error = await apiGet('/api/x').catch((e: unknown) => e)

    expect((error as ApiError).status).toBe(502)
    expect((error as ApiError).detail).toBeUndefined()
  })

  it('apiUpload posts the file as the body with only its type in the query', async () => {
    const fetchMock = stubFetch(Response.json({ ok: true }))
    const file = new File(['a,b\n'], 'Doe Family List.XLSX', {
      type: 'text/csv',
    })

    await expect(
      apiUpload('/api/admin/imports/guests/preview', file),
    ).resolves.toEqual({ ok: true })
    const [url, init] = fetchMock.mock.calls[0]
    // Never the filename: URLs end up in access logs.
    expect(url).toBe('/api/admin/imports/guests/preview?format=xlsx')
    expect(init.method).toBe('POST')
    expect(init.body).toBe(file)
    expect(init.headers).toEqual({ 'Content-Type': 'application/octet-stream' })
    expect(init.credentials).toBe('same-origin')
  })

  it('apiUpload sends an empty format for a file without an extension', async () => {
    const fetchMock = stubFetch(Response.json({}))

    await apiUpload('/api/x', new File([''], 'guests'))

    expect(fetchMock.mock.calls[0][0]).toBe('/api/x?format=')
  })

  it('apiPut sends a JSON body with the PUT method and resolves on 204', async () => {
    const fetchMock = stubFetch(new Response(null, { status: 204 }))

    await expect(
      apiPut('/api/household/address', { line1: '123 Example St' }),
    ).resolves.toBeUndefined()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/household/address')
    expect(init.method).toBe('PUT')
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(init.body)).toEqual({ line1: '123 Example St' })
    expect(init.credentials).toBe('same-origin')
  })

  it('reads the field and error type from a 422 detail list', async () => {
    stubFetch(
      Response.json(
        {
          detail: [
            { loc: ['body', 'zip'], type: 'value_error' },
            { loc: ['body', 'line1'], type: 'missing' },
          ],
        },
        { status: 422 },
      ),
    )

    const error = await apiPut('/api/x', {}).catch((e: unknown) => e)

    expect((error as ApiError).status).toBe(422)
    expect((error as ApiError).fieldErrors).toEqual([
      { field: 'zip', type: 'value_error' },
      { field: 'line1', type: 'missing' },
    ])
    expect((error as ApiError).detail).toBeUndefined()
  })

  it('has no field errors for a string detail, and still keeps the detail', async () => {
    stubFetch(Response.json({ detail: 'Not logged in' }, { status: 401 }))

    const error = await apiPut('/api/x', {}).catch((e: unknown) => e)

    expect((error as ApiError).fieldErrors).toEqual([])
    expect((error as ApiError).detail).toBe('Not logged in')
  })

  it('ignores detail entries that are not a located error', async () => {
    stubFetch(
      Response.json(
        { detail: [{ loc: [], type: 'x' }, 'oops', { type: 'y' }] },
        { status: 422 },
      ),
    )

    const error = await apiPut('/api/x', {}).catch((e: unknown) => e)

    expect((error as ApiError).fieldErrors).toEqual([])
  })

  it('apiPatch sends a JSON body with PATCH and returns the parsed body', async () => {
    const fetchMock = stubFetch(Response.json({ id: 3 }))

    await expect(apiPatch('/x', { a: 1 })).resolves.toEqual({ id: 3 })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/x')
    expect(init.method).toBe('PATCH')
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(init.body)).toEqual({ a: 1 })
    expect(init.credentials).toBe('same-origin')
  })

  it('apiDelete sends DELETE with no body and resolves on 204', async () => {
    const fetchMock = stubFetch(new Response(null, { status: 204 }))

    await expect(apiDelete('/x')).resolves.toBeUndefined()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/x')
    expect(init.method).toBe('DELETE')
    expect(init.body).toBeUndefined()
    expect(init.credentials).toBe('same-origin')
  })

  it.each([
    ['apiPatch', () => apiPatch('/x', {})],
    ['apiDelete', () => apiDelete('/x')],
  ])('%s throws an ApiError with the status and detail', async (_, call) => {
    stubFetch(Response.json({ detail: 'Item not found' }, { status: 404 }))

    const error = await call().catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(404)
    expect((error as ApiError).detail).toBe('Item not found')
  })

  it.each([
    ['apiPatch', () => apiPatch('/x', {})],
    ['apiDelete', () => apiDelete('/x')],
  ])('%s reads the fields of a 422 list', async (_, call) => {
    stubFetch(
      Response.json(
        { detail: [{ loc: ['body', 'name'], type: 'missing' }] },
        { status: 422 },
      ),
    )

    const error = await call().catch((e: unknown) => e)

    expect((error as ApiError).fieldErrors).toEqual([
      { field: 'name', type: 'missing' },
    ])
  })
})
