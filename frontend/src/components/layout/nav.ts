import type { LucideIcon } from 'lucide-react'
import { LayoutDashboard, ChartColumn, Users, Wallet, Clock, CloudAlert, Receipt, ShoppingCart, Boxes, Package, PackagePlus, ScrollText, Settings, Truck, UserCog } from 'lucide-react'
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
    label: 'Overview',
    items: [{ to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, show: backOffice }],
  },
  {
    label: 'Selling',
    items: [
      { to: '/pos', label: 'Sale screen', icon: ShoppingCart, show: () => true },
      { to: '/sales', label: 'Sales', icon: Receipt, show: backOffice },
      { to: '/shifts', label: 'Shifts', icon: Clock, show: backOffice },
      { to: '/sync-issues', label: 'Sales to review', icon: CloudAlert, show: backOffice },
    ],
  },
  {
    label: 'Money',
    items: [
      { to: '/reports', label: 'Reports', icon: ChartColumn, show: backOffice },
      { to: '/expenses', label: 'Expenses', icon: Wallet, show: backOffice },
      { to: '/customers', label: 'Customers', icon: Users, show: backOffice },
    ],
  },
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
  return me.permissions.back_office ? '/dashboard' : '/pos'
}
