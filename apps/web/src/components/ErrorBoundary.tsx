import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { AlertIcon, RefreshIcon } from './Icons'

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  hasError: boolean
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('页面渲染异常', error, info.componentStack)
  }

  render() {
    if (!this.state.hasError) return this.props.children

    return (
      <main className="fatal-state" id="main">
        <span className="fatal-state__icon" aria-hidden="true">
          <AlertIcon size={30} />
        </span>
        <h1 tabIndex={-1}>页面出了点问题</h1>
        <p>渲染时遇到了异常，刷新后可以重新进入。已填内容不会被提交。</p>
        <div className="fatal-state__actions">
          <button
            type="button"
            className="button button--primary"
            onClick={() => window.location.reload()}
          >
            <RefreshIcon size={18} />
            重新加载
          </button>
          <a className="button button--secondary" href="/">
            回今日
          </a>
        </div>
      </main>
    )
  }
}
