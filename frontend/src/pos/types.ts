import type { ProductType } from '@/lib/types'

export interface PosProduct {
  id: number
  name: string
  product_type: ProductType
  category: number | null
  category_name: string | null
  unit_symbol: string
  allow_decimal: boolean
  price: string
  barcodes: string[]
  image: string | null
  updated_at: string
}

export interface PosCategory {
  id: number
  name: string
  sort_order: number
}

export interface PosShift {
  id: string
  terminal: number
  terminal_code: string
  outlet: number
  user: number
  user_name: string
  status: 'open' | 'closed'
  opened_at: string
  opening_cash: string
  start_sequence: number
}

export interface PosSettings {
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
  scanner_max_interval_ms: number
  scanner_min_length: number
  quick_cash_amounts: number[]
}

export interface Bootstrap {
  terminal: { id: number; code: string; name: string; outlet: number; outlet_name: string }
  outlet: { id: number; code: string; name: string; address: string; phone: string }
  last_sequence: number
  shift: PosShift | null
  settings: PosSettings
  server_time: string
}

export interface CartLine {
  key: string
  productId: number
  name: string
  unitPrice: string
  quantity: string
  discount: string
  allowDecimal: boolean
  unitSymbol: string
}

export type PayMethod = 'cash' | 'card' | 'bank' | 'wallet' | 'credit'

export interface PaymentLine {
  method: PayMethod
  amount: string
  reference: string
}

export interface CustomerRef {
  id: number
  name: string
  code: string | null
  balance: string
  credit_limit: string
  available_credit: string
}

/** What a receipt needs; built locally so it can print offline. */
export interface ReceiptData {
  saleId: string
  receiptNo: string
  soldAt: string
  outletName: string
  outletAddress: string
  terminalCode: string
  cashierName: string
  customerName: string | null
  lines: { name: string; quantity: string; unitPrice: string; discount: string; total: string }[]
  subtotal: string
  discountTotal: string
  taxTotal: string
  taxRate: string
  total: string
  payments: { method: PayMethod; amount: string; reference: string }[]
  cashTendered: string
  change: string
  note: string
  offline: boolean
  voided?: boolean
  reprint?: boolean
  refund?: { total: string; method: string; reason: string; createdAt: string; lines: { name: string; quantity: string; amount: string }[] }
}
