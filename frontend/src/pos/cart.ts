import { D, qtyStr } from '@/lib/money'
import type { CartLine, CustomerRef, PosProduct } from './types'

export interface CartState {
  lines: CartLine[]
  selected: string | null
  cartDiscount: string
  customer: CustomerRef | null
  note: string
  /** Hold being resumed (deleted when the sale completes). */
  holdId: string | null
}

export const emptyCart: CartState = { lines: [], selected: null, cartDiscount: '0', customer: null, note: '', holdId: null }

export type CartAction =
  | { type: 'add'; product: PosProduct; quantity?: string }
  | { type: 'setQty'; key: string; quantity: string }
  | { type: 'inc'; key: string; by: number }
  | { type: 'remove'; key: string }
  | { type: 'select'; key: string | null }
  | { type: 'moveSelection'; by: number }
  | { type: 'lineDiscount'; key: string; discount: string }
  | { type: 'cartDiscount'; amount: string }
  | { type: 'customer'; customer: CustomerRef | null }
  | { type: 'note'; note: string }
  | { type: 'load'; state: CartState }
  | { type: 'clear' }

export function cartReducer(state: CartState, action: CartAction): CartState {
  switch (action.type) {
    case 'add': {
      const p = action.product
      const addQty = D(action.quantity ?? '1')
      const existing = state.lines.find((l) => l.productId === p.id && D(l.discount).isZero())
      if (existing) {
        const lines = state.lines.map((l) => (l === existing ? { ...l, quantity: qtyStr(D(l.quantity).plus(addQty)) } : l))
        return { ...state, lines, selected: existing.key }
      }
      const line: CartLine = {
        key: `${p.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, productId: p.id, name: p.name, unitPrice: p.price,
        quantity: qtyStr(addQty), discount: '0', allowDecimal: p.allow_decimal, unitSymbol: p.unit_symbol,
      }
      return { ...state, lines: [...state.lines, line], selected: line.key }
    }
    case 'setQty': {
      const q = D(action.quantity)
      if (q.lte(0)) return cartReducer(state, { type: 'remove', key: action.key })
      return { ...state, lines: state.lines.map((l) => (l.key === action.key ? { ...l, quantity: qtyStr(q), discount: D(l.discount).gt(D(l.unitPrice).times(q)) ? '0' : l.discount } : l)) }
    }
    case 'inc': {
      const line = state.lines.find((l) => l.key === action.key)
      if (!line) return state
      return cartReducer(state, { type: 'setQty', key: action.key, quantity: D(line.quantity).plus(action.by).toString() })
    }
    case 'remove': {
      const idx = state.lines.findIndex((l) => l.key === action.key)
      const lines = state.lines.filter((l) => l.key !== action.key)
      const next = lines[Math.min(idx, lines.length - 1)]
      return { ...state, lines, selected: next?.key ?? null, cartDiscount: lines.length ? state.cartDiscount : '0' }
    }
    case 'select':
      return { ...state, selected: action.key }
    case 'moveSelection': {
      if (!state.lines.length) return state
      const idx = state.lines.findIndex((l) => l.key === state.selected)
      const next = Math.max(0, Math.min(state.lines.length - 1, (idx < 0 ? state.lines.length : idx) + action.by))
      return { ...state, selected: state.lines[next]!.key }
    }
    case 'lineDiscount':
      return { ...state, lines: state.lines.map((l) => (l.key === action.key ? { ...l, discount: action.discount } : l)) }
    case 'cartDiscount':
      return { ...state, cartDiscount: action.amount }
    case 'customer':
      return { ...state, customer: action.customer }
    case 'note':
      return { ...state, note: action.note }
    case 'load':
      return action.state
    case 'clear':
      return emptyCart
  }
}
