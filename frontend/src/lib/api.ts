// A thin wrapper around fetch for the backend's JSON API. Requests go to the same origin
// (Vite proxies /api in dev), so the admin session cookie is sent with them.

// One entry of a 422's `detail` list: which field, and what kind of problem. The server never
// sends the submitted value back, so there is nothing else to read.
export type FieldError = { field: string; type: string }

export class ApiError extends Error {
  readonly status: number
  // The server's message (FastAPI's `detail`), when it sent one that's safe to show.
  readonly detail?: string
  // The fields a 422 named, from `loc[-1]` of each entry in its `detail` list.
  readonly fieldErrors: FieldError[]

  constructor(
    status: number,
    message: string,
    detail?: string,
    fieldErrors: FieldError[] = [],
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
    this.fieldErrors = fieldErrors
  }
}

function fieldErrorsOf(detail: unknown[]): FieldError[] {
  const found: FieldError[] = []
  for (const entry of detail) {
    if (typeof entry !== 'object' || entry === null) continue
    const { loc, type } = entry as { loc?: unknown; type?: unknown }
    if (!Array.isArray(loc) || loc.length === 0 || typeof type !== 'string') {
      continue
    }
    found.push({ field: String(loc[loc.length - 1]), type })
  }
  return found
}

async function errorBody(
  response: Response,
): Promise<{ detail?: string; fieldErrors: FieldError[] }> {
  try {
    const body: unknown = await response.json()
    if (typeof body === 'object' && body !== null && 'detail' in body) {
      if (typeof body.detail === 'string') {
        return { detail: body.detail, fieldErrors: [] }
      }
      if (Array.isArray(body.detail)) {
        return { fieldErrors: fieldErrorsOf(body.detail) }
      }
    }
  } catch {
    // Not JSON: no message to show.
  }
  return { fieldErrors: [] }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin', ...init })
  if (!response.ok) {
    const { detail, fieldErrors } = await errorBody(response)
    throw new ApiError(
      response.status,
      `${init.method ?? 'GET'} ${path} failed`,
      detail,
      fieldErrors,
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

export function apiPut<T = void>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export function apiPatch<T = void>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export function apiDelete<T = void>(path: string): Promise<T> {
  return request<T>(path, { method: 'DELETE' })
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
