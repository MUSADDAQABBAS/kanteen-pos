import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Alert } from '@/components/ui/states'
import { api, errorMessage } from '@/lib/api'
import { fmtDateTime, fmtMoney, titleCase } from '@/lib/format'
import { D } from '@/lib/money'
import { cn } from '@/lib/utils'
import { lastLocalSequence } from '@/offline/db'
import { sync } from '@/offline/sync'
import { pendingForShift } from './checkout'
import { printer } from './printer'
import type { Bootstrap } from './types'

const NOTES = [5000, 1000, 500, 100, 50, 20, 10, 5, 2, 1]

interface CloseResult {
  sales_count: number
  voided_count: number
  sales_total: string
  discount_total: string
  refunds_total: string
  payments: Record<string, string>
  refunds: Record<string, string>
  opening_cash: string
  cash_in: string
  cash_out: string
  expected_cash: string
  shift: { counted_cash: string; difference: string; opened_at: string; closed_at: string; user_name: string; terminal_code: string }
}

export function CloseShiftDialog({ boot, online, onClosed, onClose }: { boot: Bootstrap; online: boolean; onClosed: () => void; onClose: () => void }) {
  const [counts, setCounts] = React.useState<Record<number, string>>({})
  const [note, setNote] = React.useState('')
  const [pending, setPending] = React.useState<number | null>(null)
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [result, setResult] = React.useState<CloseResult | null>(null)
  const shift = boot.shift!
  React.useEffect(() => {
    const check = () => void pendingForShift(shift.id).then(setPending)
    check()
    sync.kick()
    return sync.subscribe(check)
  }, [shift.id])
  const counted = NOTES.reduce((a, n) => a.plus(D(n).times(D(counts[n] || 0))), D(0))

  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      const last = Math.max(await lastLocalSequence(boot.terminal.id), boot.last_sequence)
      const denominations = Object.fromEntries(Object.entries(counts).filter(([, v]) => v && v !== '0').map(([k, v]) => [k, Number.parseInt(v, 10)]))
      setResult(await api<CloseResult>(`shifts/${shift.id}/close/`, { method: 'POST', body: { denominations, last_sequence: last, note } }))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  const printZ = (r: CloseResult) =>
    printer.printReport({
      title: `Shift report ${r.shift.terminal_code}`,
      rows: [
        ['Cashier', r.shift.user_name], ['Opened', fmtDateTime(r.shift.opened_at)], ['Closed', fmtDateTime(r.shift.closed_at)], ['---', ''],
        ['Sales', String(r.sales_count)], ['Voided', String(r.voided_count)], ['Sales total', fmtMoney(r.sales_total)], ['Discounts', fmtMoney(r.discount_total)], ['Refunds', fmtMoney(r.refunds_total)], ['---', ''],
        ...Object.entries(r.payments).filter(([, v]) => D(v).gt(0)).map(([k, v]): [string, string] => [titleCase(k), fmtMoney(v)]), ['---', ''],
        ['Opening cash', fmtMoney(r.opening_cash)], ['Cash in', fmtMoney(r.cash_in)], ['Cash out', fmtMoney(r.cash_out)], ['Cash refunds', fmtMoney(r.refunds.cash ?? '0')],
        ['Expected cash', fmtMoney(r.expected_cash)], ['Counted cash', fmtMoney(r.shift.counted_cash)], ['Difference', fmtMoney(r.shift.difference)],
      ],
    })

  if (result) {
    const diff = D(result.shift.difference)
    return (
      <Dialog open onOpenChange={(o) => !o && onClosed()}>
        <DialogContent title="Shift closed" footer={<><Button variant="secondary" onClick={() => void printZ(result)}>Print shift report</Button><Button onClick={onClosed}>Finish</Button></>}>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Sales</dt><dd className="num text-right">{result.sales_count} · {fmtMoney(result.sales_total)}</dd>
            <dt className="text-muted-foreground">Cash you counted</dt><dd className="num text-right font-medium">{fmtMoney(result.shift.counted_cash)}</dd>
            <dt className="text-muted-foreground">Cash expected</dt><dd className="num text-right font-medium">{fmtMoney(result.expected_cash)}</dd>
          </dl>
          <div className={cn('mt-4 rounded-lg border-2 p-4 text-center', diff.isZero() ? 'border-primary bg-primary-soft' : 'border-warning bg-warning-soft')}>
            <p className="text-sm font-medium">{diff.isZero() ? 'Drawer is exact' : diff.isNegative() ? 'Drawer is short' : 'Drawer is over'}</p>
            <p className="num text-4xl font-bold">{fmtMoney(diff.abs())}</p>
          </div>
        </DialogContent>
      </Dialog>
    )
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent size="lg" title="Close shift" description="Count the cash in the drawer by note and coin. You will see the expected amount after you submit the count."
        footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!online || (pending ?? 1) > 0} onClick={() => void submit()}>Close shift with {fmtMoney(counted)}</Button></>}>
        {!online && <Alert tone="warning" className="mb-3">Closing a shift needs the connection.</Alert>}
        {pending !== null && pending > 0 && <Alert tone="warning" className="mb-3">{pending} sale{pending === 1 ? ' is' : 's are'} still waiting to reach the server. The shift can close once they have synced.</Alert>}
        <div className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-2">
          {NOTES.map((n) => (
            <label key={n} className="flex items-center gap-3">
              <span className="num w-16 text-right font-medium">{n.toLocaleString('en-PK')}</span>
              <span className="text-muted-foreground">×</span>
              <Input aria-label={`Number of ${n} rupee notes or coins`} inputMode="numeric" className="num h-11 w-20 text-right" placeholder="0" value={counts[n] ?? ''}
                onChange={(e) => /^\d{0,5}$/.test(e.target.value) && setCounts({ ...counts, [n]: e.target.value })} />
              <span className="num flex-1 text-right text-sm text-muted-foreground">{fmtMoney(D(n).times(D(counts[n] || 0)), { symbol: false })}</span>
            </label>
          ))}
        </div>
        <div className="mt-4 flex items-baseline justify-between border-t border-border pt-3"><span className="font-semibold">Counted</span><span className="num text-2xl font-bold">{fmtMoney(counted)}</span></div>
        <Input className="mt-3" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        {error && <Alert tone="danger" className="mt-3">{error}</Alert>}
      </DialogContent>
    </Dialog>
  )
}
