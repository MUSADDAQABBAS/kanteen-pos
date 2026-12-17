import { ChevronsLeft, ChevronsRight, LogOut, Menu, Monitor, Moon, Sun } from 'lucide-react'
import * as React from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router'
import { useAuth, useMe } from '@/auth/AuthProvider'
import { Logo } from '@/components/Logo'
import { Button } from '@/components/ui/button'
import { Dialog, SheetContent } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/misc'
import { getTheme, setTheme, type ThemeChoice } from '@/lib/theme'
import { titleCase } from '@/lib/format'
import { cn } from '@/lib/utils'
import { visibleNav } from './nav'
import { NotificationBell } from './Notifications'

function SidebarNav({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const me = useMe()
  return (
    <nav className="flex-1 overflow-y-auto px-2 py-3" aria-label="Main">
      {visibleNav(me).map((group) => (
        <div key={group.label} className="mb-4">
          {!collapsed && <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{group.label}</p>}
          <ul className="space-y-0.5">
            {group.items.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  onClick={onNavigate}
                  title={collapsed ? item.label : undefined}
                  className={({ isActive }) =>
                    cn(
                      'flex h-9 items-center gap-2.5 rounded-md px-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground',
                      isActive && 'bg-primary-soft text-primary-soft-foreground hover:bg-primary-soft hover:text-primary-soft-foreground',
                      collapsed && 'justify-center px-0',
                    )
                  }
                >
                  <item.icon className="size-4 shrink-0" aria-hidden />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  )
}

function UserMenu({ collapsed }: { collapsed: boolean }) {
  const me = useMe()
  const { signOut } = useAuth()
  const navigate = useNavigate()
  const [theme, setThemeState] = React.useState<ThemeChoice>(getTheme())
  const choose = (t: ThemeChoice) => {
    setTheme(t)
    setThemeState(t)
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className={cn('flex w-full items-center gap-2.5 rounded-md p-2 text-left hover:bg-muted', collapsed && 'justify-center')}>
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-[13px] font-semibold uppercase">
            {me.name.slice(0, 2)}
          </span>
          {!collapsed && (
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{me.name}</span>
              <span className="block text-[12px] text-muted-foreground">{titleCase(me.role)}</span>
            </span>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start">
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        {(
          [
            ['light', 'Light', Sun],
            ['dark', 'Dark', Moon],
            ['system', 'Same as device', Monitor],
          ] as const
        ).map(([value, label, Icon]) => (
          <DropdownMenuItem key={value} onSelect={() => choose(value)}>
            <Icon /> {label} {theme === value && <span className="ml-auto text-[12px] text-muted-foreground">Current</span>}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={async () => {
            await signOut()
            navigate('/login')
          }}
        >
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function AppShell() {
  const { settings } = useAuth()
  const [collapsed, setCollapsed] = React.useState(() => localStorage.getItem('cm-sidebar') === 'collapsed')
  const [mobileOpen, setMobileOpen] = React.useState(false)
  const toggle = () => {
    setCollapsed((c) => {
      localStorage.setItem('cm-sidebar', c ? 'open' : 'collapsed')
      return !c
    })
  }
  const name = settings?.business_name ?? 'CampusMart'
  return (
    <div className="flex h-full">
      <aside className={cn('hidden shrink-0 flex-col border-r border-border bg-surface lg:flex', collapsed ? 'w-16' : 'w-60')}>
        <div className={cn('flex h-14 items-center border-b border-border px-3', collapsed && 'justify-center')}>
          <Logo collapsed={collapsed} name={name} />
        </div>
        <SidebarNav collapsed={collapsed} />
        <div className="border-t border-border p-2">
          {!collapsed && <NotificationBell />}
          <UserMenu collapsed={collapsed} />
          <Button variant="ghost" size="sm" className={cn('mt-1 w-full text-muted-foreground', collapsed ? 'px-0' : 'justify-start')} onClick={toggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            {collapsed ? <ChevronsRight /> : <><ChevronsLeft /> Collapse</>}
          </Button>
        </div>
      </aside>

      <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent title="Navigation" className="flex flex-col">
          <div className="flex h-14 items-center border-b border-border px-3">
            <Logo name={name} />
          </div>
          <SidebarNav collapsed={false} onNavigate={() => setMobileOpen(false)} />
          <div className="border-t border-border p-2">
            <UserMenu collapsed={false} />
          </div>
        </SheetContent>
      </Dialog>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-surface px-3 lg:hidden">
          <Button variant="ghost" size="icon" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
            <Menu />
          </Button>
          <Logo name={name} />
          <span className="flex-1" />
          <NotificationBell compact />
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1400px] px-4 py-5 sm:px-6">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}
