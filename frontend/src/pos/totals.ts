/**
 * Sale arithmetic, mirroring backend/sales/totals.py exactly (same rounding, same discount split).
 * Both are tested against backend/sales/tests/totals_cases.json.
 */
import { D, Decimal, money, ZERO, type Num } from '@/lib/money'

export interface LineIn {
  quantity: Num
  unitPrice: Num
  discount?: Num
}

export interface LineOut {
  subtotal: Decimal
  lineDiscount: Decimal
  cartShare: Decimal
  tax: Decimal
  total: Decimal
}

export interface Totals {
  lines: LineOut[]
  subtotal: Decimal
  discountTotal: Decimal
  taxTotal: Decimal
  total: Decimal
  discountPct: Decimal
}

export class TotalsError extends Error {}

const HUNDRED = new Decimal(100)

/** Split `amount` across `weights` in whole paisa (largest remainder, ties to the earlier line). */
export function allocate(amount: Num, weights: Num[]): Decimal[] {
  const paisa = BigInt(D(amount).times(100).toFixed(0))
  const w = weights.map((x) => BigInt(D(x).times(100).toFixed(0)))
  const totalW = w.reduce((a, b) => a + b, 0n)
  if (paisa === 0n || totalW === 0n) return weights.map(() => ZERO)
  if (paisa > totalW) throw new TotalsError('Discount is larger than the sale.')
  const base = w.map((wi) => (paisa * wi) / totalW)
  const rema = w.map((wi) => (paisa * wi) % totalW)
  let left = paisa - base.reduce((a, b) => a + b, 0n)
  const order = w.map((_, i) => i).sort((i, j) => (rema[i]! === rema[j]! ? i - j : rema[j]! > rema[i]! ? 1 : -1))
  for (const i of order) {
    if (left <= 0n) break
    base[i]! += 1n
    left -= 1n
  }
  return base.map((b) => new Decimal(b.toString()).div(100))
}

export function computeTotals(lines: LineIn[], cartDiscount: Num, taxRate: Num): Totals {
  if (lines.length === 0) throw new TotalsError('The sale has no items.')
  const rate = D(taxRate)
  const subs: Decimal[] = []
  const nets: Decimal[] = []
  for (const line of lines) {
    const q = D(line.quantity).toDecimalPlaces(3, Decimal.ROUND_HALF_UP)
    if (q.lte(0)) throw new TotalsError('Quantity must be more than zero.')
    if (D(line.unitPrice).isNegative()) throw new TotalsError('Price cannot be negative.')
    const sub = money(q.times(D(line.unitPrice)))
    const disc = money(D(line.discount ?? 0))
    if (disc.isNegative() || disc.gt(sub)) throw new TotalsError('A line discount is larger than the line.')
    subs.push(sub)
    nets.push(sub.minus(disc))
  }
  if (D(cartDiscount).isNegative()) throw new TotalsError('Discount cannot be negative.')
  const shares = allocate(money(cartDiscount), nets)
  const out: LineOut[] = lines.map((line, i) => {
    const total = nets[i]!.minus(shares[i]!)
    const tax = rate.isZero() ? ZERO : money(total.times(rate).div(HUNDRED.plus(rate)))
    return { subtotal: subs[i]!, lineDiscount: money(D(line.discount ?? 0)), cartShare: shares[i]!, tax, total }
  })
  const subtotal = out.reduce((a, l) => a.plus(l.subtotal), ZERO)
  const total = out.reduce((a, l) => a.plus(l.total), ZERO)
  const discountTotal = subtotal.minus(total)
  return {
    lines: out,
    subtotal,
    discountTotal,
    taxTotal: out.reduce((a, l) => a.plus(l.tax), ZERO),
    total,
    discountPct: subtotal.isZero() ? ZERO : discountTotal.times(100).div(subtotal),
  }
}
