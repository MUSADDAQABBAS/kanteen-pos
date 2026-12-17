import { D, type Num } from './money'

export const TIME_ZONE = 'Asia/Karachi'
let currencySymbol = 'Rs'

export function setCurrencySymbol(symbol: string): void {
  currencySymbol = symbol || 'Rs'
}

function group(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** "Rs 1,234.50" – formatted from a Decimal string, never via float. */
export function fmtMoney(value: Num | null | undefined, opts: { symbol?: boolean; dp?: 0 | 2 } = {}): string {
  if (value === null || value === undefined) return '—'
  const dp = opts.dp ?? 2
  const d = D(value).toDecimalPlaces(dp)
  const neg = d.isNegative() && !d.isZero()
  const [i, f] = d.abs().toFixed(dp).split('.')
  const body = f ? `${group(i ?? '0')}.${f}` : group(i ?? '0')
  const sym = opts.symbol === false ? '' : `${currencySymbol} `
  return `${neg ? '−' : ''}${sym}${body}`
}

export function fmtQty(value: Num | null | undefined): string {
  if (value === null || value === undefined) return '—'
  const d = D(value)
  // Decimal#toFixed() without digits drops trailing zeros and never uses exponent notation.
  const [i, f] = d.toDecimalPlaces(3).abs().toFixed().split('.')
  return `${d.isNegative() ? '−' : ''}${group(i ?? '0')}${f ? `.${f}` : ''}`
}

export function fmtPct(value: Num | null | undefined, dp = 1): string {
  if (value === null || value === undefined) return '—'
  return `${D(value).toDecimalPlaces(dp).toFixed(dp)}%`
}

const dateTimeFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true,
})
const dateFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, day: '2-digit', month: 'short', year: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hour12: true })
const isoDateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })

export function fmtDateTime(iso: string | null | undefined): string {
  return iso ? dateTimeFmt.format(new Date(iso)) : '—'
}
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  // Plain dates ("2026-12-17") are calendar days, not instants.
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return dateFmt.format(new Date(`${iso}T12:00:00+05:00`))
  return dateFmt.format(new Date(iso))
}
export function fmtTime(iso: string | Date | null | undefined): string {
  return iso ? timeFmt.format(typeof iso === 'string' ? new Date(iso) : iso) : '—'
}

/** Today's date in the business time zone, as YYYY-MM-DD. */
export function todayISO(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400000)
  return isoDateFmt.format(d)
}

export function titleCase(s: string): string {
  return s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}
