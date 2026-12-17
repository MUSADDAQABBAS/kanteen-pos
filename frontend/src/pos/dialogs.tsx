import { useQuery } from '@tanstack/react-query'
import { useLiveQuery } from 'dexie-react-hooks'
import { Search, Trash2 } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field, Input } from '@/components/ui/input'
import { Alert, EmptyState } from '@/components/ui/states'
import { api, errorMessage, type Page } from '@/lib/api'
import { fmtMoney, fmtTime } from '@/lib/format'
import { useDebounced } from '@/lib/hooks'
import { D, isDecimalInput, money, moneyStr } from '@/lib/money'
import { cn } from '@/lib/utils'
import { db, type HeldCartRecord } from '@/offline/db'
import type { CartLine, CustomerRef } from './types'

export function DiscountDialog({ subtotal, line, current, limitPct, isOwner, onApply, onClose }: {
  subtotal: string; line: CartLine | null; current: { cart: string; line: string }; limitPct: string | null; isOwner: boolean
  onApply: (v: { cart: string; line: string }) => void; onClose: () => void
}) {
  const [target, setTarget] = React.useState<'cart' | 'line'>(line && D(current.line).gt(0) ? 'line' : 'cart')
  const [mode, setMode] = React.useState<'amount' | 'percent'>('percent')
  const [value, setValue] = React.useState('')
  const base = target === 'cart' ? D(subtotal) : line ? D(line.unitPrice).times(line.quantity) : D(0)
  const amount = money(mode === 'percent' ? base.times(D(value || 0)).div(100) : D(value || 0))
  const invalid = amount.gt(base)
  const apply = () => onApply(target === 'cart' ? { cart: moneyStr(amount), line: current.line } : { cart: current.cart, line: moneyStr(amount) })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm" title="Discount" description={isOwner ? 'Owner: no limit.' : limitPct ? `Up to ${limitPct}% without a manager. Above that, a manager approves at payment.` : undefined}
        footer={<>
          <Button variant="secondary" onClick={() => { onApply(target === 'cart' ? { cart: '0', line: current.line } : { cart: current.cart, line: '0' }); }}>Remove discount</Button>
          <Button disabled={invalid || !value} onClick={apply}>Apply {fmtMoney(amount)}</Button>
        </>}>
        <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (!invalid && value) apply() }}>
          {line && (
            <div className="grid grid-cols-2 gap-1.5">
              {(['cart', 'line'] as const).map((t) => (
                <button key={t} type="button" onClick={() => setTarget(t)} className={cn('h-12 rounded-md border text-sm font-medium', target === t ? 'border-primary bg-primary-soft' : 'border-border')}>
                  {t === 'cart' ? 'Whole sale' : `Only ${line.name}`}
                </button>
              ))}
            </div>
          )}
          <div className="grid grid-cols-2 gap-1.5">
            {(['percent', 'amount'] as const).map((m) => (
              <button key={m} type="button" onClick={() => setMode(m)} className={cn('h-12 rounded-md border text-sm font-medium', mode === m ? 'border-primary bg-primary-soft' : 'border-border')}>
                {m === 'percent' ? 'Percent %' : 'Amount Rs'}
              </button>
            ))}
          </div>
          <Field label={mode === 'percent' ? 'Percent off' : 'Rupees off'} htmlFor="disc-v" error={invalid ? 'More than the value.' : undefined}>
            <Input id="disc-v" autoFocus inputMode="decimal" className="num h-12 text-xl" value={value} onChange={(e) => isDecimalInput(e.target.value) && setValue(e.target.value)} />
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function CustomerDialog({ online, onPick, onClose }: { online: boolean; onPick: (c: CustomerRef) => void; onClose: () => void }) {
  const [text, setText] = React.useState('')
  const q = useDebounced(text.trim(), 200)
  const res = useQuery({
    queryKey: ['pos-customers', q],
    queryFn: () => api<Page<CustomerRef & { is_active: boolean }>>('customers/', { query: { search: q, is_active: true, page_size: 20 } }),
    enabled: online,
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Customer" description="Students and staff with an account. Needed for sales on credit.">
        {!online ? <Alert tone="warning" title="Offline">Customer accounts need the connection. You can still make cash sales.</Alert> : (
          <>
            <div className="relative mb-3">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input autoFocus data-scan="native" className="h-12 pl-9" placeholder="Name, roll number or phone (or scan the card)" value={text} onChange={(e) => setText(e.target.value)} />
            </div>
            {res.error ? <Alert tone="danger">{errorMessage(res.error)}</Alert> : (
              <ul className="max-h-[50vh] divide-y divide-border overflow-y-auto rounded-md border border-border">
                {res.data?.results.map((c) => (
                  <li key={c.id}>
                    <button className="flex min-h-14 w-full items-center justify-between gap-3 px-3 text-left hover:bg-muted" onClick={() => onPick(c)}>
                      <span><span className="block font-medium">{c.name}</span><span className="block text-[12px] text-muted-foreground">{c.code ?? 'No roll number'}</span></span>
                      <span className="text-right text-[13px]"><span className="block">Owes <span className="num font-medium">{fmtMoney(c.balance)}</span></span><span className="num block text-muted-foreground">{fmtMoney(c.available_credit)} available</span></span>
                    </button>
                  </li>
                ))}
                {res.data?.results.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">No customer found. A manager adds accounts in the back office.</li>}
              </ul>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function HoldsDialog({ terminalId, onResume, onClose }: { terminalId: number; onResume: (h: HeldCartRecord) => void; onClose: () => void }) {
  const holds = useLiveQuery(() => db.holds.where('terminalId').equals(terminalId).filter((h) => !h.deleted).sortBy('createdAt'), [terminalId])
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Held carts" description="Carts parked on this counter. Resume one to finish the sale.">
        {!holds?.length ? <EmptyState title="No held carts" message="Press F4 to park the current cart and serve the next customer." /> : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {holds.map((h) => {
              const total = h.lines.reduce((a, l) => a.plus(D(l.unitPrice).times(l.quantity)), D(0))
              return (
                <li key={h.id} className="flex items-center gap-2 px-3 py-2">
                  <button className="flex min-h-12 flex-1 items-center justify-between gap-3 text-left" onClick={() => onResume(h)}>
                    <span><span className="block font-medium">{h.label || `Cart ${fmtTime(h.createdAt)}`}</span>
                      <span className="block text-[12px] text-muted-foreground">{h.lines.length} item{h.lines.length === 1 ? '' : 's'} · held at {fmtTime(h.createdAt)}{h.customer ? ` · ${h.customer.name}` : ''}</span></span>
                    <span className="num font-semibold">{fmtMoney(total)}</span>
                  </button>
                  <Button variant="ghost" size="icon" aria-label="Delete held cart" onClick={() => void discardHold(h.id)}><Trash2 /></Button>
                </li>
              )
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Remove a hold locally and on the server (when reachable; retried by the hold sync otherwise). */
export async function discardHold(id: string): Promise<void> {
  await db.holds.update(id, { deleted: true, dirty: true })
  await pushHolds()
}

export async function pushHolds(): Promise<void> {
  const dirty = await db.holds.filter((h) => h.dirty).toArray()
  for (const h of dirty) {
    try {
      if (h.deleted) {
        await api(`held-carts/${h.id}/`, { method: 'DELETE' })
        await db.holds.delete(h.id)
      } else {
        await api(`held-carts/${h.id}/`, { method: 'PUT', body: { terminal: h.terminalId, label: h.label, created_at: h.createdAt, payload: { lines: h.lines, cartDiscount: h.cartDiscount, customer: h.customer, note: h.note } } })
        await db.holds.update(h.id, { dirty: false })
      }
    } catch {
      return // offline: try again later
    }
  }
}

export function NoteDialog({ note, onSave, onClose }: { note: string; onSave: (n: string) => void; onClose: () => void }) {
  const [v, setV] = React.useState(note)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm" title="Note on this sale" footer={<Button onClick={() => onSave(v.trim())}>Save note</Button>}>
        <form onSubmit={(e) => { e.preventDefault(); onSave(v.trim()) }}>
          <Input autoFocus maxLength={255} value={v} onChange={(e) => setV(e.target.value)} placeholder="e.g. Order for staff room" className="h-12" />
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function CashDialog({ shiftId, onClose }: { shiftId: string; onClose: () => void }) {
  const [kind, setKind] = React.useState<'in' | 'out'>('out')
  const [amount, setAmount] = React.useState('')
  const [reason, setReason] = React.useState('')
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [done, setDone] = React.useState(false)
  const submit = async () => {
    setBusy(true); setError('')
    try {
      await api(`shifts/${shiftId}/cash/`, { method: 'POST', body: { kind, amount, reason } })
      setDone(true)
    } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm" title="Cash in or out" description="Money added to or taken from the drawer that is not a sale (float top-up, petty cash)."
        footer={done ? <Button onClick={onClose}>Done</Button> : <Button loading={busy} disabled={!D(amount).gt(0) || !reason.trim()} onClick={() => void submit()}>Record</Button>}>
        {done ? <Alert tone="success">Recorded: {kind === 'in' ? 'cash in' : 'cash out'} {fmtMoney(amount)}.</Alert> : (
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-1.5">
              {(['in', 'out'] as const).map((k) => (
                <button key={k} type="button" onClick={() => setKind(k)} className={cn('h-12 rounded-md border text-sm font-medium', kind === k ? 'border-primary bg-primary-soft' : 'border-border')}>{k === 'in' ? 'Cash in' : 'Cash out'}</button>
              ))}
            </div>
            <Field label="Amount (Rs)" htmlFor="cm-a"><Input id="cm-a" autoFocus className="num h-12 text-lg" inputMode="decimal" value={amount} onChange={(e) => isDecimalInput(e.target.value) && setAmount(e.target.value)} /></Field>
            <Field label="Reason" htmlFor="cm-r"><Input id="cm-r" className="h-12" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={kind === 'out' ? 'e.g. Bought milk' : 'e.g. Float top-up'} /></Field>
            {error && <Alert tone="danger">{error}</Alert>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function ConfirmDialog({ title, message, confirm, onConfirm, onClose, tone = 'destructive' }: {
  title: string; message: string; confirm: string; onConfirm: () => void; onClose: () => void; tone?: 'destructive' | 'primary'
}) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm" title={title} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button autoFocus variant={tone} onClick={onConfirm}>{confirm}</Button></>}>
        <p className="text-sm">{message}</p>
      </DialogContent>
    </Dialog>
  )
}

