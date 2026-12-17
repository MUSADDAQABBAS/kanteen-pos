import { cn } from '@/lib/utils'

/** Original CampusMart mark: a stacked tray shape in the primary colour. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-8', className)} aria-hidden>
      <rect width="32" height="32" rx="7" fill="var(--primary)" />
      <path d="M8 12h16l-2 10H10L8 12Z" fill="none" stroke="var(--primary-foreground)" strokeWidth="2.2" strokeLinejoin="round" />
      <path d="M12 12a4 4 0 0 1 8 0" fill="none" stroke="var(--primary-foreground)" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  )
}

export function Logo({ collapsed = false, name = 'CampusMart' }: { collapsed?: boolean; name?: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <LogoMark className="size-7 shrink-0" />
      {!collapsed && <span className="truncate text-[15px] font-semibold tracking-tight">{name}</span>}
    </div>
  )
}
