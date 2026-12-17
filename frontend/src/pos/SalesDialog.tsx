import { useQuery } from '@tanstack/react-query'
import { useLiveQuery } from 'dexie-react-hooks'
import { ArrowLeft, Printer, Search } from 'lucide-react'
import * as React from 'react'
import { useMe } from '@/auth/AuthProvider'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field, Input, Select } from '@/components/ui/input'
import { Alert, EmptyState, ErrorState, LoadingRows } from '@/components/ui/states'
import { api, ApiError, errorMessage } from '@/lib/api'
import { fmtMoney, fmtQty, fmtTime } from '@/lib/format'
import { D } from '@/lib/money'
import { cn } from '@/lib/utils'
import { db, type OutboxRecord } from '@/offline/db'
import { approvalReady, ApprovalFields, type ApprovalValue } from './Approval'
import { printer } from './printer'
import type { Bootstrap, ReceiptData } from './types'

interface ServerSale {
  id: string
  receipt_no: string
  status: 'completed' | 'voided'
  sold_at: string
  shift: string
  shift_open: boolean
  customer: number | null
  customer_name: string | null
  cashier_name: string
  terminal_code: string
  outlet_name: string
  total: string
  subtotal: string
  discount_total: string
  tax_total: string
  cash_tendered: string
  change_given: string
  note: string
  is_offline: boolean
  items: { id: number; product_name: string; quantity: string; unit_price: string; line_discount: string; cart_discount_share: string; line_total: string; refunded_quantity: string }[]
  payments: { method: ReceiptData['payments'][number]['method']; amount: string; reference: string }[]
  refunds: { id: string; total: string; method: string; reason: string; created_at: string }[]
}

const STATUS: Record<OutboxRecord['status'], { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  synced: { label: 'Saved', tone: 'success' },
  pending: { label: 'Waiting to sync', tone: 'warning' },
  review: { label: 'Needs review', tone: 'danger' },
  rejected: { label: 'Refused', tone: 'danger' },
}

function toReceipt(s: ServerSale, boot: Bootstrap): ReceiptData {
  return {
    saleId: s.id, receiptNo: s.receipt_no, soldAt: s.sold_at, outletName: s.outlet_name, outletAddress: boot.outlet.address,
    terminalCode: s.terminal_code, cashierName: s.cashier_name, customerName: s.customer_name,
    lines: s.items.map((i) => ({ name: i.product_name, quantity: i.quantity, unitPrice: i.unit_price, discount: D(i.line_discount).plus(i.cart_discount_share).toString(), total: i.line_total })),
    subtotal: s.subtotal, discountTotal: s.discount_total, taxTotal: s.tax_total, taxRate: boot.settings.tax_rate, total: s.total,
    payments: s.payments, cashTendered: s.cash_tendered, change: s.change_given, note: s.note, offline: s.is_offline,
    voided: s.status === 'voided',
  }
}

export function SalesDialog({ boot, online, onClose }: { boot: Bootstrap; online: boolean; onClose: () => void }) {
  const shiftId = boot.shift!.id
  const recent = useLiveQuery(() => db.outbox.where('shiftId').equals(shiftId).reverse().sortBy('sequence'), [shiftId])
  const [open, setOpen] = React.useState<{ id: string; local?: OutboxRecord } | null>(null)
  const [find, setFind] = React.useState('')
  const [findError, setFindError] = React.useState('')
  const lookup = async (e: React.FormEvent) => {
    e.preventDefault()
    setFindError('')
    const code = find.trim().toUpperCase()
    if (!code) return
    const local = await db.outbox.filter((r) => r.receipt.receiptNo === code).first()
    if (local) return setOpen({ id: local.id, local })
    try {
      const s = await api<ServerSale>(`sales/receipt/${encodeURIComponent(code)}/`)
      setOpen({ id: s.id })
    } catch (err) {
      setFindError(err instanceof ApiError && err.status === 404 ? `No sale ${code} at your outlets.` : errorMessage(err))
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="xl" title={open ? 'Sale' : 'Sales and refunds'}>
        {open ? <SaleDetail boot={boot} id={open.id} local={open.local} online={online} onBack={() => setOpen(null)} /> : (
          <>
            <form onSubmit={lookup} className="mb-4 flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input data-scan="native" autoFocus className="h-12 pl-9 font-mono uppercase" placeholder={`Receipt number, e.g. ${boot.terminal.code}-000123`} value={find} onChange={(e) => setFind(e.target.value)} />
              </div>
              <Button type="submit" size="lg">Find</Button>
            </form>
            {findError && <Alert tone="danger" className="mb-3">{findError}</Alert>}
            <p className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">This shift</p>
            {!recent?.length ? <EmptyState title="No sales yet in this shift" /> : (
              <ul className="max-h-[50vh] divide-y divide-border overflow-y-auto rounded-md border border-border">
                {recent.map((r) => (
                  <li key={r.id}>
                    <button className="flex min-h-12 w-full items-center gap-3 px-3 text-left hover:bg-muted" onClick={() => setOpen({ id: r.id, local: r })}>
                      <span className="w-32 font-mono text-[13px]">{r.receipt.receiptNo}</span>
                      <span className="num w-20 text-[13px] text-muted-foreground">{fmtTime(r.receipt.soldAt)}</span>
                      <span className="flex-1 truncate text-sm">{r.receipt.lines.map((l) => l.name).join(', ')}</span>
                      <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                      <span className="num w-24 text-right font-medium">{fmtMoney(r.receipt.total)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function SaleDetail({ boot, id, local, online, onBack }: { boot: Bootstrap; id: string; local?: OutboxRecord; online: boolean; onBack: () => void }) {
  const canFetch = online && (!local || local.status === 'synced')
  const q = useQuery({ queryKey: ['pos-sale', id], queryFn: () => api<ServerSale>(`sales/${id}/`), enabled: canFetch, retry: false })
  const [mode, setMode] = React.useState<'view' | 'void' | 'refund'>('view')
  const receipt = q.data ? toReceipt(q.data, boot) : local?.receipt
  const reprint = () => receipt && void printer.printReceipt({ ...receipt, reprint: true })
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={mode === 'view' ? onBack : () => setMode('view')}><ArrowLeft /> Back</Button>
        <span className="font-mono font-semibold">{receipt?.receiptNo}</span>
        {q.data?.status === 'voided' && <Badge tone="danger">Voided</Badge>}
        {local && <Badge tone={STATUS[local.status].tone}>{STATUS[local.status].label}</Badge>}
        <span className="flex-1" />
        {mode === 'view' && receipt && <Button variant="secondary" onClick={reprint}><Printer /> Reprint</Button>}
        {mode === 'view' && q.data?.status === 'completed' && q.data.shift_open && q.data.shift === boot.shift?.id && <Button variant="destructive-soft" onClick={() => setMode('void')}>Void sale</Button>}
        {mode === 'view' && q.data?.status === 'completed' && <Button variant="secondary" onClick={() => setMode('refund')}>Refund</Button>}
      </div>
      {local && local.status !== 'synced' && (
        <Alert tone="warning" className="mb-3">{local.status === 'pending' ? 'This sale is stored on this counter and will be sent when the connection is back. Voids and refunds are possible after that.' : `The server did not accept this sale: ${local.lastError}. A manager will review it.`}</Alert>
      )}
      {canFetch && q.isPending ? <LoadingRows rows={4} /> : canFetch && q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !online && !local ? (
        <Alert tone="warning">Looking up sales needs the connection.</Alert>
      ) : mode === 'void' && q.data ? <VoidForm sale={q.data} boot={boot} onDone={() => { void q.refetch(); setMode('view') }} />
        : mode === 'refund' && q.data ? <RefundForm sale={q.data} boot={boot} onDone={() => { void q.refetch(); setMode('view') }} />
        : receipt && (
          <table className="w-full text-sm">
            <tbody>
              {receipt.lines.map((l, i) => (
                <tr key={i} className="border-b border-border"><td className="py-1.5">{l.name}</td><td className="num text-right">{fmtQty(l.quantity)} × {fmtMoney(l.unitPrice, { symbol: false })}</td><td className="num text-right">{fmtMoney(l.total)}</td></tr>
              ))}
              <tr><td className="pt-2 font-semibold" colSpan={2}>Total</td><td className="num pt-2 text-right font-semibold">{fmtMoney(receipt.total)}</td></tr>
              {q.data?.refunds.map((r) => <tr key={r.id} className="text-muted-foreground"><td colSpan={2}>Refunded {fmtTime(r.created_at)} ({r.reason})</td><td className="num text-right">− {fmtMoney(r.total)}</td></tr>)}
            </tbody>
          </table>
        )}
    </div>
  )
}

function useNeedsApproval() {
  const me = useMe()
  return me.role === 'cashier'
}

function VoidForm({ sale, boot, onDone }: { sale: ServerSale; boot: Bootstrap; onDone: () => void }) {
  const needsApproval = useNeedsApproval()
  const [reason, setReason] = React.useState('')
  const [approval, setApproval] = React.useState<ApprovalValue>({ username: '', pin: '' })
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const submit = async () => {
    setBusy(true); setError('')
    try {
      const voided = await api<ServerSale>(`sales/${sale.id}/void/`, { method: 'POST', body: { reason, approval: needsApproval ? approval : null } })
      void printer.printReceipt(toReceipt(voided, boot))
      onDone()
    } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
  }
  return (
    <div className="grid max-w-lg gap-3">
      <Alert tone="warning">Voiding cancels the whole sale ({fmtMoney(sale.total)}) and puts the items back in stock. Give the money back to the customer.</Alert>
      <Field label="Reason" htmlFor="void-r"><Input id="void-r" autoFocus className="h-12" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Wrong item scanned" /></Field>
      {needsApproval && <ApprovalFields outletId={boot.outlet.id} value={approval} onChange={setApproval} />}
      {error && <Alert tone="danger">{error}</Alert>}
      <Button variant="destructive" size="lg" loading={busy} disabled={!reason.trim() || (needsApproval && !approvalReady(approval))} onClick={() => void submit()}>Void sale</Button>
    </div>
  )
}

function RefundForm({ sale, boot, onDone }: { sale: ServerSale; boot: Bootstrap; onDone: () => void }) {
  const needsApproval = useNeedsApproval()
  const [qty, setQty] = React.useState<Record<number, string>>({})
  const [restock, setRestock] = React.useState<Record<number, boolean>>({})
  const [method, setMethod] = React.useState(sale.payments.some((p) => p.method === 'credit') ? 'credit' : 'cash')
  const [reason, setReason] = React.useState('')
  const [approval, setApproval] = React.useState<ApprovalValue>({ username: '', pin: '' })
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const lines = sale.items.filter((i) => D(qty[i.id] ?? 0).gt(0))
  const estimate = lines.reduce((a, i) => a.plus(D(i.line_total).times(D(qty[i.id]!)).div(D(i.quantity))), D(0))
  const submit = async () => {
    setBusy(true); setError('')
    try {
      const r = await api<{ id: string; total: string; method: string; reason: string; created_at: string; items: { product_name: string; quantity: string; amount: string }[] }>(`sales/${sale.id}/refund/`, {
        method: 'POST', body: { shift: boot.shift!.id, method, reason, approval: needsApproval ? approval : null, items: lines.map((i) => ({ sale_item: i.id, quantity: qty[i.id], restock: restock[i.id] ?? true })) },
      })
      void printer.printReceipt({ ...toReceipt(sale, boot), refund: { total: r.total, method: r.method, reason: r.reason, createdAt: r.created_at, lines: r.items.map((x) => ({ name: x.product_name, quantity: x.quantity, amount: x.amount })) } })
      onDone()
    } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
  }
  return (
    <div className="grid gap-3">
      <table className="w-full text-sm">
        <thead><tr className="border-b border-border text-left text-[12px] uppercase text-muted-foreground"><th className="py-2">Item</th><th className="text-right">Sold</th><th className="text-right">Refund qty</th><th className="pl-3">Item goes</th></tr></thead>
        <tbody>
          {sale.items.map((i) => {
            const left = D(i.quantity).minus(i.refunded_quantity)
            return (
              <tr key={i.id} className="border-b border-border">
                <td className="py-1.5">{i.product_name}{D(i.refunded_quantity).gt(0) && <span className="block text-[12px] text-muted-foreground">{fmtQty(i.refunded_quantity)} already refunded</span>}</td>
                <td className="num text-right">{fmtQty(i.quantity)}</td>
                <td className="text-right">
                  <Input aria-label={`Refund quantity of ${i.product_name}`} disabled={left.lte(0)} className="num ml-auto h-11 w-20 text-right" inputMode="decimal" placeholder="0" value={qty[i.id] ?? ''}
                    onChange={(e) => /^\d{0,6}(\.\d{0,3})?$/.test(e.target.value) && D(e.target.value || 0).lte(left) && setQty({ ...qty, [i.id]: e.target.value })} />
                </td>
                <td className="pl-3">
                  <div className="flex gap-1">
                    {[true, false].map((v) => (
                      <button key={String(v)} type="button" onClick={() => setRestock({ ...restock, [i.id]: v })}
                        className={cn('h-11 rounded-md border px-2.5 text-[13px] font-medium', (restock[i.id] ?? true) === v ? 'border-primary bg-primary-soft' : 'border-border')}>
                        {v ? 'Back to stock' : 'Waste'}
                      </button>
                    ))}
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Pay back as" htmlFor="rf-m">
          <Select id="rf-m" className="h-12" value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="cash">Cash from this drawer</option><option value="card">Card</option><option value="wallet">Mobile wallet</option><option value="bank">Bank transfer</option>
            {sale.customer && <option value="credit">Back to {sale.customer_name}'s account</option>}
          </Select>
        </Field>
        <Field label="Reason" htmlFor="rf-r"><Input id="rf-r" className="h-12" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Expired pack" /></Field>
      </div>
      {needsApproval && <ApprovalFields outletId={boot.outlet.id} value={approval} onChange={setApproval} />}
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm">About <span className="num font-semibold">{fmtMoney(estimate.toDecimalPlaces(2))}</span> will be refunded at the original price.</p>
        <Button size="lg" loading={busy} disabled={!lines.length || !reason.trim() || (needsApproval && !approvalReady(approval))} onClick={() => void submit()}>Refund</Button>
      </div>
    </div>
  )
}
