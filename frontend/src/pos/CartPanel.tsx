import { Minus, Percent, Plus, ShoppingBasket, StickyNote, Trash2, User, X } from 'lucide-react'
import * as React from 'react'
import { Button, Kbd } from '@/components/ui/button'
import { fmtMoney, fmtQty } from '@/lib/format'
import { D } from '@/lib/money'
import { cn } from '@/lib/utils'
import type { CartAction, CartState } from './cart'
import type { Totals } from './totals'

interface Props {
  cart: CartState
  dispatch: React.Dispatch<CartAction>
  totals: Totals | null
  heldCount: number
  onPay: () => void
  onHold: () => void
  onHolds: () => void
  onDiscount: () => void
  onCustomer: () => void
  onClear: () => void
  onNote: () => void
}

export function CartPanel({ cart, dispatch, totals, heldCount, onPay, onHold, onHolds, onDiscount, onCustomer, onClear, onNote }: Props) {
  const listRef = React.useRef<HTMLUListElement>(null)
  React.useEffect(() => {
    listRef.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [cart.selected, cart.lines.length])
  const empty = cart.lines.length === 0
  return (
    <aside className="flex w-[40%] min-w-[360px] max-w-[560px] flex-col border-l border-border bg-surface" aria-label="Cart">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Button variant={cart.customer ? 'soft' : 'secondary'} className="h-12 min-w-0 flex-1 justify-start" onClick={onCustomer}>
          <User />
          <span className="truncate">{cart.customer ? cart.customer.name : 'Add customer'}</span>
          <Kbd className="ml-auto">F8</Kbd>
        </Button>
        {cart.customer && (
          <Button variant="ghost" size="icon-lg" aria-label="Remove customer" onClick={() => dispatch({ type: 'customer', customer: null })}><X /></Button>
        )}
        <Button variant="secondary" className="h-12" onClick={onHolds} aria-label={`Held carts (${heldCount})`}>
          Held <span className="num rounded bg-muted px-1.5 text-[12px]">{heldCount}</span> <Kbd>F6</Kbd>
        </Button>
      </div>

      <ul ref={listRef} className="min-h-0 flex-1 overflow-y-auto" aria-label="Items in cart">
        {empty && (
          <li className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-muted-foreground">
            <ShoppingBasket className="size-10" aria-hidden />
            <p className="text-sm font-medium text-foreground">Ready to scan</p>
            <p className="text-[13px]">Scan a barcode, tap an item, or press F3 to search.</p>
          </li>
        )}
        {cart.lines.map((l, i) => {
          const selected = l.key === cart.selected
          const line = totals?.lines[i]
          return (
            <li key={l.key} data-selected={selected} className={cn('border-b border-border', selected && 'bg-primary-soft/60')}>
              <button type="button" className="flex w-full items-start gap-3 px-3 py-2.5 text-left" onClick={() => dispatch({ type: 'select', key: l.key })} aria-pressed={selected}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium">{l.name}</span>
                  <span className="num block text-[13px] text-muted-foreground">
                    {fmtQty(l.quantity)} {l.unitSymbol !== 'pcs' ? l.unitSymbol : ''} × {fmtMoney(l.unitPrice, { symbol: false })}
                    {D(l.discount).gt(0) && <span className="ml-2">− {fmtMoney(l.discount, { symbol: false })} off</span>}
                  </span>
                </span>
                <span className="num text-[15px] font-semibold">{fmtMoney(line ? line.subtotal.minus(line.lineDiscount) : 0, { symbol: false })}</span>
              </button>
              {selected && (
                <div className="flex items-center gap-1.5 px-3 pb-2.5">
                  <Button variant="secondary" size="icon-lg" aria-label="One less" onClick={() => dispatch({ type: 'inc', key: l.key, by: -1 })}><Minus /></Button>
                  <QtyInput value={l.quantity} allowDecimal={l.allowDecimal} onCommit={(q) => dispatch({ type: 'setQty', key: l.key, quantity: q })} />
                  <Button variant="secondary" size="icon-lg" aria-label="One more" onClick={() => dispatch({ type: 'inc', key: l.key, by: 1 })}><Plus /></Button>
                  <span className="flex-1" />
                  <Button variant="destructive-soft" size="icon-lg" aria-label={`Remove ${l.name}`} onClick={() => dispatch({ type: 'remove', key: l.key })}><Trash2 /></Button>
                </div>
              )}
            </li>
          )
        })}
      </ul>

      <div className="border-t border-border bg-surface px-3 pb-3 pt-2">
        <div className="mb-2 flex gap-1.5">
          <Button variant="secondary" className="h-12 flex-1" disabled={empty} onClick={onDiscount}><Percent /> Discount <Kbd>F7</Kbd></Button>
          <Button variant="secondary" className="h-12 flex-1" disabled={empty} onClick={onHold}>Hold <Kbd>F4</Kbd></Button>
          <Button variant="secondary" size="icon-lg" disabled={empty} onClick={onNote} aria-label="Add a note"><StickyNote /></Button>
          <Button variant="destructive-soft" className="h-12" disabled={empty} onClick={onClear}>Clear <Kbd>F9</Kbd></Button>
        </div>
        <dl className="mb-2 space-y-0.5 text-sm">
          <div className="flex justify-between text-muted-foreground"><dt>{cart.lines.length} line{cart.lines.length === 1 ? '' : 's'}</dt><dd className="num">{fmtMoney(totals?.subtotal ?? 0)}</dd></div>
          {totals && totals.discountTotal.gt(0) && <div className="flex justify-between text-muted-foreground"><dt>Discount</dt><dd className="num">− {fmtMoney(totals.discountTotal)}</dd></div>}
          {totals && totals.taxTotal.gt(0) && <div className="flex justify-between text-muted-foreground"><dt>Includes tax</dt><dd className="num">{fmtMoney(totals.taxTotal)}</dd></div>}
          {cart.note && <div className="truncate text-[12px] text-muted-foreground">Note: {cart.note}</div>}
        </dl>
        <div className="mb-3 flex items-baseline justify-between">
          <span className="text-lg font-semibold">Total</span>
          <span className="num text-[44px] font-bold leading-none tracking-tight" data-testid="cart-total">{fmtMoney(totals?.total ?? 0)}</span>
        </div>
        <Button size="xl" className="h-16 w-full text-xl" disabled={empty} onClick={onPay}>Pay <Kbd className="border-primary-foreground/40">F2</Kbd></Button>
      </div>
    </aside>
  )
}

function QtyInput({ value, allowDecimal, onCommit }: { value: string; allowDecimal: boolean; onCommit: (q: string) => void }) {
  const [text, setText] = React.useState(fmtQty(value))
  React.useEffect(() => setText(fmtQty(value)), [value])
  const commit = () => {
    const clean = text.replace(/,/g, '')
    if (D(clean).gt(0)) onCommit(allowDecimal ? clean : D(clean).toDecimalPlaces(0).toString())
    else setText(fmtQty(value))
  }
  return (
    <input aria-label="Quantity" inputMode="decimal" className="num h-12 w-20 rounded-md border border-input bg-background text-center text-[15px] font-semibold"
      value={text} onChange={(e) => (allowDecimal ? /^\d{0,6}(\.\d{0,3})?$/ : /^\d{0,6}$/).test(e.target.value) && setText(e.target.value)}
      onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); (e.target as HTMLInputElement).blur() } }} onFocus={(e) => e.target.select()} />
  )
}
