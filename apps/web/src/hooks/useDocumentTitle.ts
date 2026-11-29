import { useEffect, useState } from 'react'

export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · 李笑笑厨房`
  }, [title])
}

export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value)

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])

  return debounced
}
