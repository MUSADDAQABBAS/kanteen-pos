import type { LucideIcon } from 'lucide-react'
import { Boxes, Package, PackagePlus, ScrollText, Settings, Truck, UserCog } from 'lucide-react'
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
const backOffice = (me: Me) => me.permissions.back_office

export const NAV: NavGroup[] = [
  {
    label: 'Catalogue & stock',
    items: [
      { to: '/products', label: 'Products', icon: Package, show: () => true },
      { to: '/stock', label: 'Stock', icon: Boxes, show: backOffice },
      { to: '/purchases', label: 'Purchases', icon: PackagePlus, show: backOffice },
      { to: '/suppliers', label: 'Suppliers', icon: Truck, show: backOffice },
    ],
  },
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
