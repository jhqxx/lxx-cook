import { useCallback, useEffect, useState } from 'react'
import type { DependencyList } from 'react'
import { ApiError, isApiError } from '../api/client'

export type AsyncStatus = 'loading' | 'success' | 'error'

export interface AsyncDataResult<T> {
  data: T | null
  error: ApiError | null
  status: AsyncStatus
  isLoading: boolean
  isRefreshing: boolean
  reload: () => void
}

interface AsyncDataState<T> {
  data: T | null
  error: ApiError | null
  status: AsyncStatus
}

/**
 * 一层轻量查询状态：加载中 / 成功 / 出错，保留旧数据供刷新失败时展示。
 * 请求切换或卸载时 abort，避免把过期响应写回页面。
 */
export function useAsyncData<T>(
  load: (signal: AbortSignal) => Promise<T>,
  deps: DependencyList,
): AsyncDataResult<T> {
  const [state, setState] = useState<AsyncDataState<T>>({
    data: null,
    error: null,
    status: 'loading',
  })
  const [reloadKey, setReloadKey] = useState(0)

  const reload = useCallback(() => {
    setReloadKey((key) => key + 1)
  }, [])

  useEffect(() => {
    const controller = new AbortController()

    setState((previous) => ({
      data: previous.data,
      error: null,
      status: 'loading',
    }))

    void (async () => {
      try {
        const data = await load(controller.signal)
        if (controller.signal.aborted) return
        setState({ data, error: null, status: 'success' })
      } catch (error) {
        if (controller.signal.aborted) return

        const apiError = isApiError(error)
          ? error
          : new ApiError('页面加载失败，请重试', {
              code: 'UNKNOWN_ERROR',
              status: 0,
            })

        setState((previous) => ({
          data: previous.data,
          error: apiError,
          status: 'error',
        }))
      }
    })()

    return () => controller.abort()
    // load 由调用方按 deps 重建；这里只跟随显式依赖与手动重试。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey, ...deps])

  return {
    ...state,
    isLoading: state.status === 'loading',
    isRefreshing: state.status === 'loading' && state.data !== null,
    reload,
  }
}
