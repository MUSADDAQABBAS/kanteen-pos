/**
 * Money and quantity arithmetic. Everything goes through decimal.js; JS floats are never used
 * for amounts. Amounts are strings on the wire (DRF COERCE_DECIMAL_TO_STRING).
 */
import Decimal from 'decimal.js'

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP })

export { Decimal }
export type Num = Decimal.Value

export const ZERO = new Decimal(0)

export function D(value: Num | null | undefined): Decimal {
  if (value === null || value === undefined || value === '') return ZERO
  try {
    return new Decimal(value)
  } catch {
    return ZERO
  }
}

/** Round to paisa (2 dp, half up) – same rule as the server. */
export function money(value: Num): Decimal {
  return D(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
}

export function qty(value: Num): Decimal {
  return D(value).toDecimalPlaces(3, Decimal.ROUND_HALF_UP)
}

export function sum(values: Num[]): Decimal {
  return values.reduce<Decimal>((acc, v) => acc.plus(D(v)), ZERO)
}

/** Wire format for amounts: fixed 2 dp string. */
export function moneyStr(value: Num): string {
  return money(value).toFixed(2)
}

export function qtyStr(value: Num): string {
  return qty(value).toFixed(3)
}

/** Is this a valid non-negative decimal input string? */
export function isDecimalInput(value: string, dp = 2): boolean {
  return new RegExp(`^\\d{0,9}(\\.\\d{0,${dp}})?$`).test(value)
}
