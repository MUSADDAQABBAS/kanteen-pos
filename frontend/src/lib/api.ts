/** Thin fetch wrapper: same-origin session cookie, CSRF header, typed errors. */

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly errors: Record<string, unknown> | undefined
  readonly data: Record<string, unknown>

  constructor(status: number, message: string, code: string, data: Record<string, unknown> = {}) {
    super(message)
    this.status = status
    this.code = code
    this.data = data
    this.errors = data.errors as Record<string, unknown> | undefined
  }

  /** True when the server could not be reached at all. */
  get isNetwork(): boolean {
    return this.status === 0
  }
}

export type Query = Record<string, string | number | boolean | null | undefined>

export interface Page<T> {
  count: number
  next: string | null
  previous: string | null
  results: T[]
}

function readCookie(name: string): string | null {
  const match = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`))
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null
}

let csrfPromise: Promise<void> | null = null
async function ensureCsrf(): Promise<string> {
  let token = readCookie('cm_csrftoken')
  if (!token) {
    csrfPromise ??= fetch('/api/auth/csrf/', { credentials: 'same-origin' }).then(() => undefined)
    await csrfPromise
    csrfPromise = null
    token = readCookie('cm_csrftoken')
  }
  return token ?? ''
}

export function buildUrl(path: string, query?: Query): string {
  const url = path.startsWith('/') ? path : `/api/${path}`
  if (!query) return url
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') params.set(k, String(v))
  }
  const qs = params.toString()
  return qs ? `${url}${url.includes('?') ? '&' : '?'}${qs}` : url
}

interface Options {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  query?: Query
  signal?: AbortSignal
  timeoutMs?: number
}

export async function api<T>(path: string, opts: Options = {}): Promise<T> {
  const method = opts.method ?? 'GET'
  const headers: Record<string, string> = { Accept: 'application/json' }
  let body: BodyInit | undefined
  if (opts.body instanceof FormData) {
    body = opts.body
  } else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }
  if (method !== 'GET') headers['X-CSRFToken'] = await ensureCsrf()

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 20000)
  opts.signal?.addEventListener('abort', () => controller.abort())
  let res: Response
  try {
    res = await fetch(buildUrl(path, opts.query), {
      method,
      headers,
      body,
      credentials: 'same-origin',
      signal: controller.signal,
    })
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check the internet connection and try again.', 'network')
  } finally {
    clearTimeout(timer)
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  let data: unknown
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (!res.ok) {
    const obj = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
    let message = typeof obj.detail === 'string' ? obj.detail : ''
    if (!message) {
      message =
        res.status >= 500
          ? 'The server had a problem. Try again; if it keeps happening, tell the manager.'
          : res.status === 403
            ? 'You do not have permission to do this.'
            : res.status === 404
              ? 'Not found. It may have been removed or you may not have access.'
              : 'The request was not accepted.'
    }
    if (res.status === 403 && message.includes('credentials were not provided')) {
      message = 'Your session has ended. Please sign in again.'
    }
    throw new ApiError(res.status, message, typeof obj.code === 'string' ? obj.code : String(res.status), obj)
  }
  return data as T
}

/** Fetch all pages of a list endpoint (used for small lookup lists). */
export async function apiAll<T>(path: string, query?: Query): Promise<T[]> {
  const out: T[] = []
  let page = 1
  for (;;) {
    const data = await api<Page<T> | T[]>(path, { query: { ...query, page, page_size: 500 } })
    if (Array.isArray(data)) return data
    out.push(...data.results)
    if (!data.next) return out
    page += 1
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error) return err.message
  return 'Something went wrong. Please try again.'
}

/** Download a file from an API endpoint (CSV/XLSX exports) keeping the session cookie. */
export async function download(path: string, query?: Query): Promise<void> {
  const res = await fetch(buildUrl(path, query), { credentials: 'same-origin' })
  if (!res.ok) throw new ApiError(res.status, 'The export could not be created. Try again.', 'export')
  const blob = await res.blob()
  const disposition = res.headers.get('Content-Disposition') ?? ''
  const name = /filename="?([^"]+)"?/.exec(disposition)?.[1] ?? 'export'
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
