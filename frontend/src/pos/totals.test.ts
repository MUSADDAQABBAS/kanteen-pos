import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { D } from '@/lib/money'
import { allocate, computeTotals } from './totals'

interface Case {
  name: string
  tax_rate: string
  cart_discount: string
  lines: { quantity: string; unit_price: string; discount: string }[]
  expect: { subtotal: string; discount_total: string; tax_total: string; total: string; lines: { cart_share: string; tax: string; total: string }[] }
}

const cases: Case[] = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../backend/sales/tests/totals_cases.json', import.meta.url)), 'utf8'),
)

describe('computeTotals matches the server', () => {
  for (const c of cases) {
    it(c.name, () => {
      const t = computeTotals(c.lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unit_price, discount: l.discount })), c.cart_discount, c.tax_rate)
      expect([t.subtotal, t.discountTotal, t.taxTotal, t.total].map((x) => x.toFixed(2))).toEqual([
        c.expect.subtotal, c.expect.discount_total, c.expect.tax_total, c.expect.total,
      ])
      expect(t.lines.map((l) => [l.cartShare.toFixed(2), l.tax.toFixed(2), l.total.toFixed(2)])).toEqual(
        c.expect.lines.map((l) => [l.cart_share, l.tax, l.total]),
      )
    })
  }
})

describe('allocate', () => {
  it('always adds up exactly (random)', () => {
    let seed = 42
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
    for (let n = 0; n < 500; n++) {
      const weights = Array.from({ length: 1 + Math.floor(rnd() * 10) }, () => D(Math.floor(rnd() * 500000)).div(100))
      const total = weights.reduce((a, b) => a.plus(b), D(0))
      const amount = total.times(Math.floor(rnd() * 101)).div(100).toDecimalPlaces(2, 1)
      const parts = allocate(amount, weights)
      expect(parts.reduce((a, b) => a.plus(b), D(0)).toFixed(2)).toBe(amount.toFixed(2))
      parts.forEach((p, i) => expect(p.lte(weights[i]!)).toBe(true))
    }
  })
})
