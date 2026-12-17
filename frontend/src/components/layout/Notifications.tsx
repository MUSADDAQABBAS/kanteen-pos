import { useQuery } from '@tanstack/react-query'
import { Bell } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useMe } from '@/auth/AuthProvider'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/misc'
import { api, type Page } from '@/lib/api'
import { fmtDateTime } from '@/lib/format'
import { useAction } from '@/lib/hooks'
import { cn } from '@/lib/utils'

interface Note { id: number; kind: string; level: 'info' | 'warning' | 'critical'; title: string; message: string; link: string; created_at: string; is_read: boolean; outlet_name: string | null }

/** Alerts (low stock, expiry, cash differences, sales to review) for managers and the owner. */
export function NotificationBell({ compact }: { compact?: boolean }) {
  const me = useMe()
  const navigate = useNavigate()
  const q = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<Page<Note>>('notifications/', { query: { open: 1, page_size: 20 } }),
    enabled: me.permissions.back_office, refetchInterval: 120_000,
  })
  const readAll = useAction(() => api('notifications/read_all/', { method: 'POST' }), { invalidate: [['notifications']] })
  if (!me.permissions.back_office) return null
  const unread = q.data?.results.filter((n) => !n.is_read).length ?? 0
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size={compact ? 'icon' : 'sm'} className={cn('relative', !compact && 'w-full justify-start')} aria-label={`Alerts${unread ? `, ${unread} unread` : ''}`}>
          <Bell />{!compact && 'Alerts'}
          {unread > 0 && <span className="num ml-auto rounded-full bg-warning px-1.5 text-[11px] font-semibold text-white">{unread}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side={compact ? 'bottom' : 'right'} className="w-96 max-w-[calc(100vw-1rem)]">
        <div className="flex items-center justify-between"><DropdownMenuLabel>Alerts</DropdownMenuLabel>{unread > 0 && <Button size="sm" variant="link" onClick={() => readAll.mutate(undefined)}>Mark all read</Button>}</div>
        <DropdownMenuSeparator />
        <div className="max-h-96 overflow-y-auto">
          {!q.data?.results.length && <p className="px-2 py-4 text-center text-sm text-muted-foreground">No open alerts.</p>}
          {q.data?.results.map((n) => (
            <DropdownMenuItem key={n.id} className="items-start" onSelect={() => { void api(`notifications/${n.id}/read/`, { method: 'POST' }); if (n.link) navigate(n.link) }}>
              <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.level === 'critical' ? 'bg-destructive' : n.level === 'warning' ? 'bg-warning' : 'bg-border-strong')} aria-hidden />
              <span className="min-w-0">
                <span className={cn('block text-sm', !n.is_read && 'font-semibold')}>{n.title}</span>
                <span className="block text-[12px] text-muted-foreground">{n.level === 'critical' ? 'Urgent · ' : ''}{n.outlet_name ? `${n.outlet_name} · ` : ''}{fmtDateTime(n.created_at)}</span>
              </span>
            </DropdownMenuItem>
          ))}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
