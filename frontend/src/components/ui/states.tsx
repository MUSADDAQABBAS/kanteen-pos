import { AlertTriangle, Inbox, RefreshCw, WifiOff } from 'lucide-react'
import type * as React from 'react'
import { ApiError, errorMessage } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Button } from './button'
import { Skeleton } from './misc'

export function LoadingRows({ rows = 6, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('space-y-2 p-4', className)} role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-8 w-full" />
      ))}
    </div>
  )
}

export function EmptyState({
  title, message, action, icon, className,
}: { title: string; message?: React.ReactNode; action?: React.ReactNode; icon?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 px-6 py-14 text-center', className)}>
      <div className="mb-1 text-muted-foreground [&_svg]:size-8">{icon ?? <Inbox />}</div>
      <p className="text-sm font-semibold">{title}</p>
      {message && <p className="max-w-sm text-sm text-muted-foreground">{message}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  const offline = error instanceof ApiError && error.isNetwork
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 px-6 py-14 text-center', className)} role="alert">
      <div className="mb-1 text-muted-foreground [&_svg]:size-8">{offline ? <WifiOff /> : <AlertTriangle />}</div>
      <p className="text-sm font-semibold">{offline ? 'You are offline' : 'This could not be loaded'}</p>
      <p className="max-w-md text-sm text-muted-foreground">
        {offline ? 'This screen needs the internet connection. It will work again once you are back online.' : errorMessage(error)}
      </p>
      {onRetry && (
        <Button variant="secondary" size="sm" className="mt-2" onClick={onRetry}>
          <RefreshCw /> Try again
        </Button>
      )}
    </div>
  )
}

export function Alert({
  tone = 'neutral', title, children, className, icon,
}: { tone?: 'neutral' | 'warning' | 'danger' | 'success'; title?: string; children?: React.ReactNode; className?: string; icon?: React.ReactNode }) {
  const tones = {
    neutral: 'border-border bg-surface-2',
    warning: 'border-warning/40 bg-warning-soft text-warning-soft-foreground',
    danger: 'border-destructive/40 bg-destructive-soft text-destructive-soft-foreground',
    success: 'border-primary/30 bg-primary-soft text-primary-soft-foreground',
  }
  return (
    <div className={cn('flex gap-3 rounded-md border px-3 py-2.5 text-sm', tones[tone], className)} role={tone === 'danger' ? 'alert' : 'status'}>
      {icon && <div className="mt-0.5 shrink-0 [&_svg]:size-4">{icon}</div>}
      <div className="min-w-0">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cn(title && 'mt-0.5')}>{children}</div>}
      </div>
    </div>
  )
}
