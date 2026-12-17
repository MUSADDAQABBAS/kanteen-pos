import { Banknote, CreditCard, Landmark, Smartphone, Trash2, UserRound } from 'lucide-react'
import * as React from 'react'
import { Button, Kbd } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Alert } from '@/components/ui/states'
import { fmtMoney } from '@/lib/format'
import { D, isDecimalInput, money, moneyStr, sum, ZERO } from '@/lib/money'
import { cn } from '@/lib/utils'
import type { CustomerRef, PaymentLine, PayMethod } from './types'

const METHODS: { id: PayMethod; label: string; icon: React.ComponentType<{ className?: string }>; key?: string }[] = [
  { id: 'cash', label: 'Cash', icon: Banknote, key: 'F2' },
  { id: 'card', label: 'Card', icon: CreditCard, key: 'F3' },
  { id: 'wallet', label: 'Mobile wallet', icon: Smartphone, key: 'F4' },
  { id: 'bank', label: 'Bank transfer', icon: Landmark },
  { id: 'credit', label: 'On account', icon: UserRound },
]
const NEEDS_REF: PayMethod[] = ['wallet', 'bank']
const QUICK_KEYS = ['F7', 'F8', 'F9']

interface Props {
  total: string
  quickCash: number[]
  customer: CustomerRef | null
  online: boolean
  busy: boolean
  error: string
  onComplete: (payments: PaymentLine[], cashTendered: string) => void
  onClose: () => void
}

export function PaymentDialog({ total, quickCash, customer, online, busy, error, onComplete, onClose }: Props) {
  const [payments, setPayments] = React.useState<PaymentLine[]>([])
  const [method, setMethod] = React.useState<PayMethod>('cash')
  const [amount, setAmount] = React.useState('')
  const [reference, setReference] = React.useState('')
  const [localError, setLocalError] = React.useState('')
  const amountRef = React.useRef<HTMLInputElement>(null)
  const refRef = React.useRef<HTMLInputElement>(null)

  const paid = sum(payments.map((p) => p.amount))
  const remaining = money(D(total).minus(paid))
  const typed = amount ? D(amount) : remaining
  const change = method === 'cash' && typed.gt(remaining) ? typed.minus(remaining) : ZERO

  React.useEffect(() => {
    amountRef.current?.focus()
  }, [method, payments.length])

  const choose = (m: PayMethod) => {
    setLocalError('')
    setMethod(m)
    setAmount('')
    setReference('')
  }

  /** Add the typed (or remaining) amount with the current method; complete when fully paid. */
  const addPayment = (override?: string) => {
    setLocalError('')
    const value = money(override !== undefined ? D(override) : typed)
    if (value.lte(0)) return setLocalError('Enter an amount.')
    if (method !== 'cash' && value.gt(remaining)) return setLocalError(`Only cash can be more than the ${fmtMoney(remaining)} left to pay.`)
    if (NEEDS_REF.includes(method) && !reference.trim()) {
      refRef.current?.focus()
      return setLocalError('Enter the transaction reference number.')
    }
    if (method === 'credit') {
      if (!customer) return setLocalError('Add a customer to the sale before charging it to their account.')
      if (!online) return setLocalError('Charging to an account needs the connection.')
      if (value.gt(D(customer.available_credit))) return setLocalError(`${customer.name} has ${fmtMoney(customer.available_credit)} credit available.`)
    }
    const applied = value.gt(remaining) ? remaining : value
    const next = [...payments, { method, amount: moneyStr(applied), reference: reference.trim() }]
    const tendered = method === 'cash' ? value : ZERO
    if (money(D(total).minus(sum(next.map((p) => p.amount)))).isZero()) {
      const cashTotal = sum(next.filter((p) => p.method === 'cash').map((p) => p.amount))
      const priorCash = sum(payments.filter((p) => p.method === 'cash').map((p) => p.amount))
      onComplete(next, moneyStr(method === 'cash' ? priorCash.plus(tendered) : cashTotal))
    } else {
      setPayments(next)
      setAmount('')
      setReference('')
    }
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const keys: Record<string, () => void> = {
      F2: () => choose('cash'),
      F3: () => choose('card'),
      F4: () => choose('wallet'),
      F6: () => { if (method === 'cash') addPayment(remaining.toString()) },
    }
    quickCash.slice(0, 3).forEach((v, i) => { keys[QUICK_KEYS[i]!] = () => { if (method === 'cash') addPayment(String(v)) } })
    const fn = keys[e.key]
    if (fn) {
      e.preventDefault()
      e.stopPropagation()
      if (!busy) fn()
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent size="lg" title="Take payment" onKeyDown={onKeyDown} onEscapeKeyDown={(e) => busy && e.preventDefault()}>
        <div className="grid gap-4 md:grid-cols-[1fr_1.1fr]">
          <div className="grid content-start gap-3">
            <div className="rounded-lg bg-surface-2 p-4">
              <p className="text-sm text-muted-foreground">{payments.length ? 'Left to pay' : 'To pay'}</p>
              <p className="num text-4xl font-bold tracking-tight" data-testid="to-pay">{fmtMoney(remaining)}</p>
              {payments.length > 0 && <p className="num mt-1 text-sm text-muted-foreground">of {fmtMoney(total)}</p>}
            </div>
            <div className={cn('rounded-lg border-2 p-4', change.gt(0) ? 'border-primary bg-primary-soft' : 'border-dashed border-border')}>
              <p className="text-sm font-medium">Change due</p>
              <p className="num text-[40px] font-bold leading-tight tracking-tight whitespace-nowrap text-primary-soft-foreground" data-testid="change-due">{fmtMoney(change)}</p>
            </div>
            {payments.length > 0 && (
              <ul className="divide-y divide-border rounded-md border border-border">
                {payments.map((p, i) => (
                  <li key={i} className="flex items-center gap-2 px-3 py-2 text-sm">
                    <span className="flex-1">{METHODS.find((m) => m.id === p.method)?.label}{p.reference && <span className="text-muted-foreground"> · {p.reference}</span>}</span>
                    <span className="num font-medium">{fmtMoney(p.amount)}</span>
                    <Button size="icon-sm" variant="ghost" aria-label="Remove payment" onClick={() => setPayments(payments.filter((_, j) => j !== i))}><Trash2 /></Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="grid content-start gap-3">
            <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Payment method">
              {METHODS.map((m) => (
                <button key={m.id} role="radio" aria-checked={method === m.id} onClick={() => choose(m.id)}
                  disabled={m.id === 'credit' && (!customer || !online)}
                  className={cn('flex h-14 flex-col items-center justify-center gap-0.5 rounded-md border text-[13px] font-medium disabled:opacity-40',
                    method === m.id ? 'border-primary bg-primary-soft text-primary-soft-foreground' : 'border-border hover:bg-muted')}>
                  <m.icon className="size-4" />
                  <span>{m.label} {m.key && <span className="text-[11px] opacity-70">{m.key}</span>}</span>
                </button>
              ))}
            </div>
            <form onSubmit={(e) => { e.preventDefault(); addPayment() }} className="grid gap-2">
              <label htmlFor="pay-amount" className="text-[13px] font-medium">{method === 'cash' ? 'Cash given' : 'Amount'} <span className="font-normal text-muted-foreground">(empty = {fmtMoney(remaining)})</span></label>
              <input ref={amountRef} id="pay-amount" inputMode="decimal" autoComplete="off" placeholder={moneyStr(remaining)}
                className="num h-14 rounded-md border border-input bg-background px-3 text-right text-2xl font-semibold focus-visible:outline-2 focus-visible:outline-ring"
                value={amount} onChange={(e) => isDecimalInput(e.target.value) && setAmount(e.target.value)} />
              {NEEDS_REF.includes(method) && (
                <input ref={refRef} aria-label="Reference number" placeholder="Transaction reference" value={reference} onChange={(e) => setReference(e.target.value)}
                  className="h-12 rounded-md border border-input bg-background px-3 text-[15px] focus-visible:outline-2 focus-visible:outline-ring" />
              )}
              {method === 'cash' && (
                <div className="grid grid-cols-4 gap-1.5">
                  <Button variant="secondary" className="h-12" onClick={() => addPayment(remaining.toString())}>Exact <Kbd>F6</Kbd></Button>
                  {quickCash.slice(0, 3).map((v, i) => (
                    <Button key={v} variant="secondary" className="num h-12" disabled={D(v).lt(remaining)} onClick={() => addPayment(String(v))}>
                      {v.toLocaleString('en-PK')} <Kbd>{QUICK_KEYS[i]}</Kbd>
                    </Button>
                  ))}
                </div>
              )}
              {method === 'credit' && customer && <p className="text-[13px] text-muted-foreground">{customer.name}: {fmtMoney(customer.available_credit)} credit available.</p>}
              {(localError || error) && <Alert tone="danger">{localError || error}</Alert>}
              <Button type="submit" size="xl" className="mt-1 h-14" loading={busy}>
                {typed.gte(remaining) ? 'Complete sale' : 'Add part payment'} <Kbd className="border-primary-foreground/40">Enter</Kbd>
              </Button>
            </form>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
