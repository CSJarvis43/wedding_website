import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError, apiGet, apiPost } from './api'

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
})
