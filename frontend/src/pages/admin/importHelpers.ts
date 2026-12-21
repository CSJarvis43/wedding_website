import { ApiError } from '@/lib/api'

// Helpers shared by the admin import pages: table classes, the text link, and the
// functions that read an API error. (The Alert component is in importParts.tsx.)

export const headerCell =
  'px-4 py-3 text-left align-bottom text-xs font-medium tracking-caps text-sage-deep uppercase'
export const cell = 'px-4 py-3 align-top text-ink'
export const rowClass = 'border-b border-line hover:bg-lilac-wash'
export const textLink =
  'text-terracotta underline underline-offset-4 hover:text-terracotta-deep'

export function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`
}

export function errorMessage(error: unknown, fallback: string) {
  if (error instanceof ApiError && error.detail) return error.detail
  return fallback
}

export function isUnauthorized(error: unknown) {
  return error instanceof ApiError && error.status === 401
}
