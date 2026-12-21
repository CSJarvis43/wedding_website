// A thin wrapper around fetch for the backend's JSON API. Requests go to the same origin
// (Vite proxies /api in dev), so the admin session cookie is sent with them.

export class ApiError extends Error {
  readonly status: number
  // The server's message (FastAPI's `detail`), when it sent one that's safe to show.
  readonly detail?: string

  constructor(status: number, message: string, detail?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

async function errorDetail(response: Response): Promise<string | undefined> {
  try {
    const body: unknown = await response.json()
    if (
      typeof body === 'object' &&
      body !== null &&
      'detail' in body &&
      typeof body.detail === 'string'
    ) {
      return body.detail
    }
  } catch {
    // Not JSON: no message to show.
  }
  return undefined
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin', ...init })
  if (!response.ok) {
    throw new ApiError(
      response.status,
      `${init.method ?? 'GET'} ${path} failed`,
      await errorDetail(response),
    )
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export function apiGet<T>(path: string): Promise<T> {
  return request<T>(path)
}

export function apiPost<T = void>(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    signal,
    ...(body === undefined
      ? {}
      : {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
  })
}

// Sends the file itself as the body (not multipart), so the server can cap it while
// reading and never spool it to disk. Only the extension goes in the URL, never the
// filename: URLs end up in access logs, and a guest list's name can hold family names.
export function apiUpload<T>(path: string, file: File): Promise<T> {
  const dot = file.name.lastIndexOf('.')
  const format = dot === -1 ? '' : file.name.slice(dot + 1).toLowerCase()
  return request<T>(`${path}?format=${encodeURIComponent(format)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
  })
}
