import { describe, expect, it } from 'vitest'
import { fmtMoney, fmtQty } from './format'
import { D, money, moneyStr, sum } from './money'

describe('money', () => {
  it('adds without float error', () => {
    expect(sum(['0.1', '0.2']).toString()).toBe('0.3')
    expect(moneyStr(D('19.99').times(3))).toBe('59.97')
  })
  it('rounds half up to paisa like the server', () => {
    expect(money('2.345').toFixed(2)).toBe('2.35')
    expect(money('2.344').toFixed(2)).toBe('2.34')
  })
  it('formats amounts with grouping', () => {
    expect(fmtMoney('1234567.5')).toBe('Rs 1,234,567.50')
    expect(fmtMoney('-42')).toBe('−Rs 42.00')
    expect(fmtMoney('500', { dp: 0, symbol: false })).toBe('500')
  })
  it('formats quantities', () => {
    expect(fmtQty('141.000')).toBe('141')
    expect(fmtQty('1.250')).toBe('1.25')
    expect(fmtQty('-3')).toBe('−3')
  })
})
