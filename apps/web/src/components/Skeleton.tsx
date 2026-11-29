import type { CSSProperties, ReactNode } from 'react'

interface SkeletonProps {
  width?: CSSProperties['width']
  height?: CSSProperties['height']
  className?: string
  radius?: CSSProperties['borderRadius']
}

export function Skeleton({
  width = '100%',
  height = 16,
  className = '',
  radius,
}: SkeletonProps) {
  return (
    <span
      className={`skeleton ${className}`.trim()}
      style={{ width, height, borderRadius: radius }}
      aria-hidden="true"
    />
  )
}

export function SkeletonLines({ count = 3 }: { count?: number }) {
  return (
    <span className="skeleton-lines" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <Skeleton
          key={index}
          height={12}
          width={index === count - 1 ? '64%' : '100%'}
        />
      ))}
    </span>
  )
}

interface LoadingRegionProps {
  label: string
  children: ReactNode
}

export function LoadingRegion({ label, children }: LoadingRegionProps) {
  return (
    <div className="loading-region" aria-busy="true">
      <p className="sr-only" role="status">
        {label}
      </p>
      {children}
    </div>
  )
}
