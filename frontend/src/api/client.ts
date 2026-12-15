import { apiErrorMessage } from '@/i18n/errors'

// REST-клиент LightCord. Сессия — cookie lc_session (HttpOnly), credentials: include.
// Транспорт: fetch. В dev Vite проксирует /api и /ws на localhost:8080 (vite.config.ts);
// в проде Caddy отдаёт статику и проксирует /api/* и /ws на app.

export class ApiError extends Error {
  readonly code: string
  readonly status: number
  /** Тело ответа целиком (например, submitted_at у account_pending). */
  readonly body: unknown

  constructor(status: number, code: string, body: unknown, message?: string) {
    super(message ?? apiErrorMessage(code))
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.body = body
  }
}

async function parseBody(res: Response): Promise<unknown> {
  const text = await res.text()
  if (!text) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

function toApiError(status: number, body: unknown): ApiError {
  let code = 'internal_error'
  let message: string | undefined
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>
    if (typeof b.code === 'string') code = b.code
    if (typeof b.message === 'string') message = b.message
  }
  if (status === 401) code = code === 'internal_error' ? 'unauthorized' : code
  if (status === 403 && code === 'internal_error') code = 'forbidden'
  if (status === 404 && code === 'internal_error') code = 'not_found'
  if (status === 409 && code === 'internal_error') code = 'conflict'
  if (status === 413) code = 'payload_too_large'
  if (status === 415) code = 'unsupported_media'
  if (status === 429) code = 'rate_limited'
  return new ApiError(status, code, body, message ?? apiErrorMessage(code))
}

async function request<T>(method: string, path: string, body?: unknown, formData?: FormData): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      method,
      credentials: 'include',
      headers: formData ? undefined : body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: formData ?? (body !== undefined ? JSON.stringify(body) : undefined),
    })
  } catch {
    throw new ApiError(0, 'network_error', null)
  }
  const parsed = await parseBody(res)
  if (!res.ok) throw toApiError(res.status, parsed)
  return parsed as T
}

export const api = {
  get<T>(path: string): Promise<T> {
    return request<T>('GET', path)
  },
  post<T>(path: string, body?: unknown): Promise<T> {
    return request<T>('POST', path, body)
  },
  patch<T>(path: string, body?: unknown): Promise<T> {
    return request<T>('PATCH', path, body)
  },
  put<T>(path: string, body?: unknown): Promise<T> {
    return request<T>('PUT', path, body)
  },
  del<T>(path: string): Promise<T> {
    return request<T>('DELETE', path)
  },
  upload<T>(path: string, formData: FormData): Promise<T> {
    return request<T>('POST', path, undefined, formData)
  },
  putForm<T>(path: string, formData: FormData): Promise<T> {
    return request<T>('PUT', path, undefined, formData)
  },
}
