import { DEFAULT_API_BASE, DEFAULT_PROXY_PATH } from './constants'

const configuredBase = import.meta.env.VITE_API_BASE?.trim()

/**
 * 基地址优先读 VITE_API_BASE；没有配置时，开发环境走同源代理，
 * 构建产物回退到默认 Mock 绝对地址。
 */
export const API_BASE = (
  configuredBase || (import.meta.env.DEV ? DEFAULT_PROXY_PATH : DEFAULT_API_BASE)
).replace(/\/+$/, '')

const REQUEST_TIMEOUT_MS = 15_000

export interface ApiErrorOptions {
  code: string
  status: number
  requestId?: string
  details?: unknown
}

export class ApiError extends Error {
  readonly code: string
  readonly status: number
  readonly requestId?: string
  readonly details?: unknown

  constructor(message: string, options: ApiErrorOptions) {
    super(message)
    this.name = 'ApiError'
    this.code = options.code
    this.status = options.status
    this.requestId = options.requestId
    this.details = options.details
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError
}

export type QueryValue = string | number | boolean | null | undefined

interface RequestOptions {
  signal?: AbortSignal
  query?: Record<string, QueryValue>
}

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const url = new URL(
    `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`,
    window.location.origin,
  )

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue
      url.searchParams.set(key, String(value))
    }
  }

  return url.toString()
}

function fallbackMessage(status: number): string {
  // 契约内 404 会带 error.code（如 INVENTORY_ITEM_NOT_FOUND）与中文 message；
  // 走到这里的 404 通常是没有契约错误体的未知路由，不能误报成「记录不在了」。
  if (status === 404) return '请求的接口不存在，后端可能还没实现这个端点'
  if (status === 409) return '数据刚刚被改过，请刷新后再试'
  if (status === 422) return '提交的内容有一项不合法'
  if (status === 429) return '操作太频繁，请稍后再试'
  if (status >= 500) return '服务出了点问题，这次操作没有保存'
  return '请求没有成功，请重试'
}

interface ErrorPayload {
  error?: {
    code?: unknown
    message?: unknown
    details?: unknown
    requestId?: unknown
  }
}

async function readErrorPayload(response: Response): Promise<ErrorPayload | null> {
  try {
    const text = await response.text()
    if (!text) return null
    return JSON.parse(text) as ErrorPayload
  } catch {
    return null
  }
}

/**
 * 统一请求封装：拼接 VITE_API_BASE、超时、错误归一化、requestId 提取。
 * 组件不直接调用 fetch，也不硬编码后端地址。
 */
export async function request<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const { signal: externalSignal, query } = options

  if (externalSignal?.aborted) {
    throw new DOMException('请求已取消', 'AbortError')
  }

  const controller = new AbortController()
  let timedOut = false

  const timeoutId = window.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, REQUEST_TIMEOUT_MS)

  const forwardAbort = () => controller.abort()
  externalSignal?.addEventListener('abort', forwardAbort, { once: true })

  try {
    const response = await fetch(buildUrl(path, query), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })

    const headerRequestId = response.headers.get('X-Request-Id') ?? undefined

    if (!response.ok) {
      const payload = await readErrorPayload(response)
      const error = payload?.error
      throw new ApiError(
        typeof error?.message === 'string' && error.message.trim()
          ? error.message
          : fallbackMessage(response.status),
        {
          code:
            typeof error?.code === 'string'
              ? error.code
              : `HTTP_${response.status}`,
          status: response.status,
          requestId:
            typeof error?.requestId === 'string'
              ? error.requestId
              : headerRequestId,
          details: error?.details,
        },
      )
    }

    if (response.status === 204) {
      return undefined as T
    }

    const text = await response.text()
    if (!text) {
      throw new ApiError('服务返回了空响应', {
        code: 'INVALID_RESPONSE',
        status: response.status,
        requestId: headerRequestId,
      })
    }

    try {
      return JSON.parse(text) as T
    } catch {
      throw new ApiError('服务返回的数据不是合法 JSON', {
        code: 'INVALID_RESPONSE',
        status: response.status,
        requestId: headerRequestId,
      })
    }
  } catch (error) {
    if (error instanceof ApiError) throw error

    if (timedOut) {
      throw new ApiError('请求超时，请稍后重试', {
        code: 'TIMEOUT',
        status: 0,
      })
    }

    if (externalSignal?.aborted) {
      throw error
    }

    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error
    }

    throw new ApiError('连不上厨房服务，请检查网络或 VITE_API_BASE 配置', {
      code: 'NETWORK_ERROR',
      status: 0,
    })
  } finally {
    window.clearTimeout(timeoutId)
    externalSignal?.removeEventListener('abort', forwardAbort)
  }
}
