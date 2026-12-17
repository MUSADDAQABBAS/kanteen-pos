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

export type ProductType = 'packaged' | 'prepared' | 'ingredient'

export interface Category {
  id: number
  name: string
  sort_order: number
  is_active: boolean
}

export interface Unit {
  id: number
  name: string
  symbol: string
  allow_decimal: boolean
}

export interface Product {
  id: number
  name: string
  sku: string | null
  product_type: ProductType
  category: number | null
  category_name: string | null
  unit: number
  unit_symbol: string
  allow_decimal: boolean
  sale_price: string
  cost_price?: string
  track_stock: boolean
  reorder_level: string
  image: string | null
  is_active: boolean
  barcodes: string[]
  outlet_prices: { outlet: number; sale_price: string }[]
  stock_quantity: string | null
  avg_cost?: string | null
  needs_count: boolean | null
  created_at: string
  updated_at: string
}

export interface PriceChange {
  id: number
  outlet: number | null
  outlet_name: string | null
  old_sale_price: string | null
  new_sale_price: string | null
  old_cost_price?: string | null
  new_cost_price?: string | null
  changed_by_name: string | null
  changed_at: string
  note: string
}

export interface Movement {
  id: number
  created_at: string
  product: number
  product_name: string
  outlet: number
  outlet_name: string
  kind: string
  kind_label: string
  quantity: string
  unit_cost?: string
  value?: string
  balance_after: string
  avg_cost_after?: string
  reason: string
  reference_type: string
  reference_id: string
  user_name: string | null
}

export interface Supplier {
  id: number
  name: string
  contact_person: string
  phone: string
  email: string
  address: string
  notes: string
  opening_balance: string
  is_active: boolean
  balance: string | null
  created_at: string
}

export interface PurchaseItem {
  id: number
  product: number
  product_name: string
  unit_symbol: string
  quantity: string
  unit_cost: string
  line_total: string
  expiry_date: string | null
}

export interface Purchase {
  id: number
  outlet: number
  outlet_name: string
  supplier: number
  supplier_name: string
  invoice_number: string
  purchase_date: string
  notes: string
  total: string
  paid: string | null
  item_count: number | null
  created_by_name: string
  created_at: string
  items?: PurchaseItem[]
}

export interface LedgerRow {
  date: string
  type: string
  reference: string
  outlet: string
  debit: string
  credit: string
  balance: string
  id: number
}
