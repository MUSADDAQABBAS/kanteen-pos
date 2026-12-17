export type Role = 'owner' | 'manager' | 'cashier'

export interface OutletRef {
  id: number
  code: string
  name: string
}

export interface Me {
  id: number
  username: string
  name: string
  role: Role
  outlets: OutletRef[]
  has_pin: boolean
  permissions: {
    see_cost: boolean
    manage_catalogue: boolean
    manage_stock: boolean
    void_refund_without_approval: boolean
    manage_users: boolean
    manage_settings: boolean
    view_audit: boolean
    back_office: boolean
  }
}

export interface Outlet {
  id: number
  code: string
  name: string
  address: string
  phone: string
  is_active: boolean
  created_at: string
}

export interface Terminal {
  id: number
  code: string
  name: string
  outlet: number
  outlet_name: string
  is_active: boolean
  created_at: string
}

export interface User {
  id: number
  username: string
  display_name: string
  name: string
  role: Role
  outlets: number[]
  is_active: boolean
  has_pin: boolean
  last_login: string | null
  date_joined: string
}

export interface BusinessSettings {
  business_name: string
  address: string
  phone: string
  tax_number: string
  currency_symbol: string
  tax_rate: string
  receipt_header: string
  receipt_footer: string
  logo: string | null
  manager_discount_limit_pct: string
  cashier_discount_limit_pct: string
  manager_can_see_cost?: boolean
  scanner_max_interval_ms: number
  scanner_min_length: number
  expiry_alert_days?: number
  quick_cash_amounts: number[]
  updated_at: string
}

export interface AuditEntry {
  id: number
  created_at: string
  username: string
  action: string
  entity_type: string
  entity_id: string
  entity_label: string
  outlet: number | null
  outlet_name: string | null
  old_values: Record<string, unknown> | null
  new_values: Record<string, unknown> | null
  ip_address: string | null
}
