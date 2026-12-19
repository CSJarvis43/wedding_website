import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError, apiGet, apiPost, apiUpload } from './api'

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
})
