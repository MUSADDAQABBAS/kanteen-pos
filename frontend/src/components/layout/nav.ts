import type { LucideIcon } from 'lucide-react'
import { Settings, ScrollText, UserCog } from 'lucide-react'
import type { Me } from '@/lib/types'

export interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  show: (me: Me) => boolean
}

export interface NavGroup {
  label: string
  items: NavItem[]
}

const owner = (me: Me) => me.role === 'owner'

export const NAV: NavGroup[] = [
  {
    label: 'Administration',
    items: [
      { to: '/settings', label: 'Settings', icon: Settings, show: owner },
      { to: '/audit', label: 'Audit log', icon: ScrollText, show: (me) => me.permissions.view_audit },
      { to: '/account', label: 'My account', icon: UserCog, show: () => true },
    ],
  },
]

export function visibleNav(me: Me): NavGroup[] {
  return NAV.map((g) => ({ ...g, items: g.items.filter((i) => i.show(me)) })).filter((g) => g.items.length > 0)
}

export function homePath(me: Me): string {
  return visibleNav(me)[0]?.items[0]?.to ?? '/account'
}
