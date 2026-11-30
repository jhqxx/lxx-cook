import type { ReactNode } from 'react'
import type { ApiError } from '../api/client'
import { AlertIcon, RefreshIcon } from './Icons'

interface EmptyStateProps {
  icon?: ReactNode
  title: string
  description?: ReactNode
  primaryAction?: ReactNode
  secondaryAction?: ReactNode
  compact?: boolean
}

export function EmptyState({
  icon,
  title,
  description,
  primaryAction,
  secondaryAction,
  compact = false,
}: EmptyStateProps) {
  return (
    <section
      className={`empty-state ${compact ? 'empty-state--compact' : ''}`.trim()}
      role="status"
    >
      {icon ? (
        <span className="empty-state__icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <h2 className="empty-state__title">{title}</h2>
      {description ? (
        <p className="empty-state__description">{description}</p>
      ) : null}
      {primaryAction || secondaryAction ? (
        <div className="empty-state__actions">
          {primaryAction}
          {secondaryAction}
        </div>
      ) : null}
    </section>
  )
}

function headingForError(error: ApiError): string {
  if (error.code === 'NETWORK_ERROR') return '连不上厨房服务'
  if (error.code === 'TIMEOUT') return '请求超时了'
  if (error.code === 'INVALID_RESPONSE') return '收到的数据不符合契约'
  if (error.status === 404) {
    return error.code === 'HTTP_404'
      ? '接口不存在或尚未实现'
      : '这条记录已经不在了'
  }
  if (error.status >= 500) return '厨房服务开了个小差'
  return '页面没取到数据'
}

interface ErrorStateProps {
  title?: string
  error: ApiError
  onRetry?: () => void
  secondaryAction?: ReactNode
}

export function ErrorState({
  title,
  error,
  onRetry,
  secondaryAction,
}: ErrorStateProps) {
  return (
    <section className="error-state" role="alert">
      <span className="error-state__icon" aria-hidden="true">
        <AlertIcon size={26} />
      </span>
      <div className="error-state__body">
        <h2 className="error-state__title">{title ?? headingForError(error)}</h2>
        <p className="error-state__message">{error.message}</p>
        <div className="error-state__actions">
          {onRetry ? (
            <button type="button" className="button button--primary" onClick={onRetry}>
              <RefreshIcon size={18} />
              重试
            </button>
          ) : null}
          {secondaryAction}
        </div>
        <details className="diagnostics">
          <summary>诊断信息</summary>
          <dl>
            <div>
              <dt>错误码</dt>
              <dd>{error.code}</dd>
            </div>
            <div>
              <dt>HTTP 状态</dt>
              <dd>{error.status || '—'}</dd>
            </div>
            <div>
              <dt>requestId</dt>
              <dd>{error.requestId ?? '服务未返回'}</dd>
            </div>
          </dl>
        </details>
      </div>
    </section>
  )
}

interface NoticeProps {
  tone?: 'info' | 'warning'
  title: string
  children?: ReactNode
  action?: ReactNode
}

export function Notice({
  tone = 'info',
  title,
  children,
  action,
}: NoticeProps) {
  return (
    <div className={`notice notice--${tone}`} role="status">
      <div className="notice__body">
        <strong>{title}</strong>
        {children ? <span>{children}</span> : null}
      </div>
      {action ? <div className="notice__action">{action}</div> : null}
    </div>
  )
}
