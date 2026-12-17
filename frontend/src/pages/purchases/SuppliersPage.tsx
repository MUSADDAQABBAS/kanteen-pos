import { useQuery } from '@tanstack/react-query'
import { Plus, Truck } from 'lucide-react'
import * as React from 'react'
import { useMe } from '@/auth/AuthProvider'
import { DataTable, type Col } from '@/components/DataTable'
import { FilterBar, PageHeader } from '@/components/layout/PageHeader'
import { ProductSearch } from '@/components/ProductSearch'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/input'
import { EmptyState, LoadingRows } from '@/components/ui/states'
import { api, type Page } from '@/lib/api'
import { fmtDate, fmtMoney, fmtQty, titleCase, todayISO } from '@/lib/format'
import { fieldErrors, useAction, useDebounced } from '@/lib/hooks'
import { D, isDecimalInput } from '@/lib/money'
import type { LedgerRow, Product, Supplier } from '@/lib/types'

export function SuppliersPage() {
  const [search, setSearch] = React.useState('')
  const [page, setPage] = React.useState(1)
  const [editing, setEditing] = React.useState<Supplier | 'new' | null>(null)
  const [ledger, setLedger] = React.useState<Supplier | null>(null)
  const q = useDebounced(search)
  const list = useQuery({ queryKey: ['suppliers', q, page], queryFn: () => api<Page<Supplier>>('suppliers/', { query: { search: q, page } }) })
  const cols: Col<Supplier>[] = [
    { id: 'name', header: 'Supplier', cell: (s) => <div><p className="font-medium">{s.name} {!s.is_active && <Badge>Inactive</Badge>}</p><p className="text-[12px] text-muted-foreground">{[s.contact_person, s.phone].filter(Boolean).join(' · ') || '—'}</p></div> },
    { id: 'bal', header: 'You owe', align: 'right', cell: (s) => <span className={D(s.balance).gt(0) ? 'font-semibold' : 'text-muted-foreground'}>{fmtMoney(s.balance)}</span> },
    { id: 'act', header: '', className: 'w-40 text-right', cell: (s) => (
      <div className="flex justify-end gap-1">
        <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setLedger(s) }}>Account</Button>
        <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setEditing(s) }}>Edit</Button>
      </div>
    ) },
  ]
  return (
    <>
      <PageHeader title="Suppliers" description="Who you buy from, what you owe them, payments and returns." actions={<Button onClick={() => setEditing('new')}><Plus /> Add supplier</Button>} />
      <FilterBar><Field label="Search" htmlFor="sus" className="w-64"><Input id="sus" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} placeholder="Name, contact or phone" /></Field></FilterBar>
      <Card>
        <DataTable columns={cols} data={list.data?.results} rowKey={(s) => s.id} loading={list.isPending} error={list.error} onRetry={() => list.refetch()}
          onRowClick={setLedger} page={page} total={list.data?.count} onPageChange={setPage}
          empty={<EmptyState icon={<Truck />} title="No suppliers yet" action={<Button onClick={() => setEditing('new')}><Plus /> Add supplier</Button>} />} />
      </Card>
      {editing && <SupplierDialog supplier={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {ledger && <LedgerDialog supplier={ledger} onClose={() => setLedger(null)} />}
    </>
  )
}

function SupplierDialog({ supplier, onClose }: { supplier: Supplier | null; onClose: () => void }) {
  const [form, setForm] = React.useState({
    name: supplier?.name ?? '', contact_person: supplier?.contact_person ?? '', phone: supplier?.phone ?? '', email: supplier?.email ?? '',
    address: supplier?.address ?? '', notes: supplier?.notes ?? '', opening_balance: supplier?.opening_balance ?? '0', is_active: supplier?.is_active ?? true,
  })
  const save = useAction((f: typeof form) => (supplier ? api(`suppliers/${supplier.id}/`, { method: 'PATCH', body: f }) : api('suppliers/', { method: 'POST', body: f })),
    { success: 'Supplier saved', invalidate: [['suppliers']], onSuccess: onClose })
  const errs = fieldErrors(save.error)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={supplier ? `Edit ${supplier.name}` : 'Add supplier'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="sup-form" loading={save.isPending}>Save</Button></>}>
        <form id="sup-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(form) }}>
          <Field label="Name" htmlFor="sn" error={errs.name} className="sm:col-span-2" required><Input id="sn" autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Contact person" htmlFor="sc"><Input id="sc" value={form.contact_person} onChange={(e) => setForm({ ...form, contact_person: e.target.value })} /></Field>
          <Field label="Phone" htmlFor="sp"><Input id="sp" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
          <Field label="Email" htmlFor="se" error={errs.email}><Input id="se" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          <Field label="Owed at start (Rs)" htmlFor="sob" hint="Balance before using the system." error={errs.opening_balance}><Input id="sob" className="num" inputMode="decimal" value={form.opening_balance} onChange={(e) => isDecimalInput(e.target.value) && setForm({ ...form, opening_balance: e.target.value })} /></Field>
          <Field label="Address" htmlFor="sa" className="sm:col-span-2"><Input id="sa" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
          <Field label="Notes" htmlFor="sno" className="sm:col-span-2"><Textarea id="sno" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          <Checkbox label="Active" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
        </form>
      </DialogContent>
    </Dialog>
  )
}

function LedgerDialog({ supplier, onClose }: { supplier: Supplier; onClose: () => void }) {
  const q = useQuery({ queryKey: ['supplier-ledger', supplier.id], queryFn: () => api<{ opening_balance: string; rows: LedgerRow[] }>(`suppliers/${supplier.id}/ledger/`) })
  const [mode, setMode] = React.useState<'pay' | 'return' | null>(null)
  const last = q.data?.rows.at(-1)?.balance ?? q.data?.opening_balance
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="xl" title={supplier.name} description={`You owe ${fmtMoney(last ?? supplier.balance)}`}
        footer={<><Button variant="secondary" onClick={() => setMode('return')}>Return goods</Button><Button onClick={() => setMode('pay')}>Record payment</Button></>}>
        {q.isPending ? <LoadingRows /> : !q.data?.rows.length ? <EmptyState title="No transactions yet" /> : (
          <table className="w-full text-sm">
            <thead><tr className="border-b border-border text-[12px] uppercase text-muted-foreground"><th className="py-2 text-left">Date</th><th className="text-left">Type</th><th className="text-left">Reference</th><th className="text-right">Bought</th><th className="text-right">Paid / returned</th><th className="text-right">Balance</th></tr></thead>
            <tbody>
              <tr className="border-b border-border text-muted-foreground"><td className="py-2" colSpan={5}>Owed at start</td><td className="num text-right">{fmtMoney(q.data.opening_balance, { symbol: false })}</td></tr>
              {q.data.rows.map((r) => (
                <tr key={`${r.type}-${r.id}`} className="border-b border-border last:border-0">
                  <td className="num py-2">{fmtDate(r.date)}</td><td>{titleCase(r.type)}</td><td className="max-w-56 truncate text-muted-foreground">{r.reference}{r.outlet ? ` · ${r.outlet}` : ''}</td>
                  <td className="num text-right">{D(r.credit).gt(0) ? fmtMoney(r.credit, { symbol: false }) : ''}</td>
                  <td className="num text-right">{D(r.debit).gt(0) ? fmtMoney(r.debit, { symbol: false }) : ''}</td>
                  <td className="num text-right font-medium">{fmtMoney(r.balance, { symbol: false })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {mode === 'pay' && <PaymentDialog supplier={supplier} owed={last ?? '0'} onClose={() => setMode(null)} />}
        {mode === 'return' && <ReturnDialog supplier={supplier} onClose={() => setMode(null)} />}
      </DialogContent>
    </Dialog>
  )
}

function PaymentDialog({ supplier, owed, onClose }: { supplier: Supplier; owed: string; onClose: () => void }) {
  const me = useMe()
  const [form, setForm] = React.useState({ amount: '', payment_date: todayISO(), method: 'cash', reference: '', notes: '', outlet: me.role !== 'owner' ? me.outlets[0]?.id ?? '' : '' as number | '' })
  const save = useAction(() => api('supplier-payments/', { method: 'POST', body: { ...form, supplier: supplier.id, outlet: form.outlet || null } }),
    { success: 'Payment recorded', invalidate: [['suppliers'], ['supplier-ledger', supplier.id]], onSuccess: onClose })
  const errs = fieldErrors(save.error)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm" title={`Pay ${supplier.name}`} description={`Currently owed: ${fmtMoney(owed)}`}
        footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!D(form.amount).gt(0)} loading={save.isPending} onClick={() => save.mutate(undefined)}>Record payment</Button></>}>
        <div className="grid gap-3">
          <Field label="Amount (Rs)" htmlFor="pa" error={errs.amount}><Input id="pa" autoFocus className="num" inputMode="decimal" value={form.amount} onChange={(e) => isDecimalInput(e.target.value) && setForm({ ...form, amount: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Date" htmlFor="pd"><Input id="pd" type="date" value={form.payment_date} onChange={(e) => setForm({ ...form, payment_date: e.target.value })} /></Field>
            <Field label="Method" htmlFor="pm"><Select id="pm" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}><option value="cash">Cash</option><option value="bank">Bank transfer</option><option value="cheque">Cheque</option><option value="wallet">Mobile wallet</option></Select></Field>
          </div>
          <Field label="Reference" htmlFor="pr" hint="Cheque or transaction number."><Input id="pr" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></Field>
          {me.outlets.length > 1 && <Field label="Paid from outlet" htmlFor="po"><Select id="po" value={form.outlet} onChange={(e) => setForm({ ...form, outlet: e.target.value ? Number(e.target.value) : '' })}>{me.role === 'owner' && <option value="">Head office</option>}{me.outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field>}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function ReturnDialog({ supplier, onClose }: { supplier: Supplier; onClose: () => void }) {
  const me = useMe()
  const [outlet, setOutlet] = React.useState(me.outlets[0]?.id ?? 0)
  const [reason, setReason] = React.useState('')
  const [date, setDate] = React.useState(todayISO())
  const [lines, setLines] = React.useState<{ product: Product; quantity: string; credit_amount: string }[]>([])
  const save = useAction(() => api('supplier-returns/', { method: 'POST', body: {
    supplier: supplier.id, outlet, reason, return_date: date,
    items: lines.map((l) => ({ product: l.product.id, quantity: l.quantity, credit_amount: l.credit_amount || null })),
  } }), { success: 'Return recorded and stock reduced', invalidate: [['suppliers'], ['supplier-ledger', supplier.id], ['stock']], onSuccess: onClose })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg" title={`Return goods to ${supplier.name}`} description="Stock leaves at its average cost. The credit reduces what you owe; change it if the supplier credits a different amount."
        footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!lines.length || !reason.trim() || lines.some((l) => !D(l.quantity).gt(0))} loading={save.isPending} onClick={() => save.mutate(undefined)}>Record return</Button></>}>
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="From outlet" htmlFor="ro"><Select id="ro" value={outlet} onChange={(e) => setOutlet(Number(e.target.value))}>{me.outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field>
            <Field label="Date" htmlFor="rd"><Input id="rd" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="Reason" htmlFor="rr"><Input id="rr" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Damaged cartons" /></Field>
          </div>
          <ProductSearch onPick={(p) => !lines.some((l) => l.product.id === p.id) && setLines([...lines, { product: p, quantity: '1', credit_amount: '' }])} types={['packaged', 'ingredient']} />
          {lines.map((l, i) => (
            <div key={l.product.id} className="flex items-center gap-2">
              <span className="flex-1 text-sm font-medium">{l.product.name}</span>
              <Input aria-label="Quantity" className="num w-24 text-right" value={l.quantity} onChange={(e) => isDecimalInput(e.target.value, 3) && setLines(lines.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} />
              <Input aria-label="Credit amount" placeholder="Credit (auto)" className="num w-32 text-right" value={l.credit_amount} onChange={(e) => isDecimalInput(e.target.value) && setLines(lines.map((x, j) => (j === i ? { ...x, credit_amount: e.target.value } : x)))} />
              <Button size="sm" variant="ghost" onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</Button>
            </div>
          ))}
          {lines.length > 0 && <p className="text-[12px] text-muted-foreground">Quantities are in each item’s unit ({lines.map((l) => `${l.product.name}: ${fmtQty(l.quantity)} ${l.product.unit_symbol}`).join(', ')}).</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
