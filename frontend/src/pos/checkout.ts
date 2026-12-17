import { api, ApiError } from '@/lib/api'
import { D, moneyStr, qtyStr, sum } from '@/lib/money'
import { allocateAndStore, db, lastLocalSequence, type OutboxRecord } from '@/offline/db'
import { sync } from '@/offline/sync'
import type { CartState } from './cart'
import { computeTotals } from './totals'
import type { Bootstrap, PaymentLine, ReceiptData } from './types'

export interface CheckoutInput {
  boot: Bootstrap
  cart: CartState
  payments: PaymentLine[]
  cashTendered: string
  cashierName: string
  cashierId: number
  catalogueVersion: string | null
  approval: { username: string; pin: string } | null
}

export class CheckoutError extends Error {
  readonly code: string
  constructor(message: string, code = 'checkout') {
    super(message)
    this.code = code
  }
}

function build(input: CheckoutInput, sequence: number, offline: boolean) {
  const { boot, cart } = input
  const shift = boot.shift!
  const totals = computeTotals(cart.lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, discount: l.discount })), cart.cartDiscount, boot.settings.tax_rate)
  const id = crypto.randomUUID()
  const receiptNo = `${boot.terminal.code}-${String(sequence).padStart(6, '0')}`
  const soldAt = new Date().toISOString()
  const cash = sum(input.payments.filter((p) => p.method === 'cash').map((p) => p.amount))
  const tendered = D(input.cashTendered).gt(cash) ? D(input.cashTendered) : cash
  const payload: Record<string, unknown> = {
    id, terminal: boot.terminal.id, shift: shift.id, sequence, receipt_no: receiptNo, sold_at: soldAt,
    items: cart.lines.map((l) => ({ product: l.productId, quantity: qtyStr(l.quantity), unit_price: moneyStr(l.unitPrice), discount: moneyStr(l.discount) })),
    payments: input.payments.map((p) => ({ method: p.method, amount: moneyStr(p.amount), reference: p.reference.trim() })),
    cart_discount: moneyStr(cart.cartDiscount), cash_tendered: moneyStr(tendered), customer: cart.customer?.id ?? null,
    note: cart.note, offline, catalogue_version: input.catalogueVersion, total: moneyStr(totals.total),
    approval: input.approval,
  }
  const receipt: ReceiptData = {
    saleId: id, receiptNo, soldAt, outletName: boot.outlet.name, outletAddress: boot.outlet.address,
    terminalCode: boot.terminal.code, cashierName: input.cashierName, customerName: cart.customer?.name ?? null,
    lines: cart.lines.map((l, i) => ({ name: l.name, quantity: l.quantity, unitPrice: l.unitPrice, discount: totals.lines[i]!.lineDiscount.plus(totals.lines[i]!.cartShare).toString(), total: totals.lines[i]!.total.toString() })),
    subtotal: totals.subtotal.toString(), discountTotal: totals.discountTotal.toString(), taxTotal: totals.taxTotal.toString(),
    taxRate: boot.settings.tax_rate, total: totals.total.toString(),
    payments: input.payments.map((p) => ({ ...p, amount: moneyStr(p.amount) })), cashTendered: moneyStr(tendered),
    change: moneyStr(tendered.minus(cash)), note: cart.note, offline,
  }
  const record = (status: OutboxRecord['status']): OutboxRecord => ({
    id, userId: input.cashierId, terminalId: boot.terminal.id, shiftId: shift.id, sequence, status, payload, receipt, attempts: 0, lastError: '',
    createdAt: soldAt, syncedAt: status === 'synced' ? soldAt : null,
  })
  return { record, totals }
}

/** Needs the server before it can be called done (credit, manager approval). */
export function needsServer(input: Pick<CheckoutInput, 'payments' | 'approval'>): boolean {
  return input.payments.some((p) => p.method === 'credit') || !!input.approval
}

/**
 * Complete a sale. Ordinary sales are saved to IndexedDB first (so they survive a crash or an
 * outage) and then synced. Sales that need the server are sent first and stored once accepted.
 */
export async function checkout(input: CheckoutInput): Promise<ReceiptData> {
  const terminalId = input.boot.terminal.id
  if (needsServer(input)) {
    const sequence = Math.max(await lastLocalSequence(terminalId), input.boot.last_sequence) + 1
    const { record } = build(input, sequence, false)
    const draft = record('synced')
    try {
      await api('sales/', { method: 'POST', body: draft.payload, timeoutMs: 15000 })
    } catch (err) {
      if (err instanceof ApiError && err.isNetwork) {
        throw new CheckoutError('This sale needs a connection (credit or manager approval). Take another payment method or try again when online.', 'offline')
      }
      throw new CheckoutError(err instanceof Error ? err.message : 'The server refused the sale.', err instanceof ApiError ? err.code : 'refused')
    }
    const stored = await allocateAndStore(terminalId, input.boot.last_sequence, (seq) => {
      if (seq !== sequence) throw new CheckoutError('Receipt numbering changed while saving. Reprint from recent sales.')
      return draft
    })
    return stored.receipt
  }
  const offline = !sync.snapshot.online
  const stored = await allocateAndStore(terminalId, input.boot.last_sequence, (seq) => build(input, seq, offline).record('pending'))
  void sync.refreshCounts()
  sync.kick()
  return stored.receipt
}

export async function pendingForShift(shiftId: string): Promise<number> {
  return db.outbox.where('shiftId').equals(shiftId).filter((r) => r.status === 'pending').count()
}
