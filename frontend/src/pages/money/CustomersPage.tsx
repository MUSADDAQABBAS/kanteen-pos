import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Plus, Printer, Users } from 'lucide-react'
import * as React from 'react'
import { createPortal } from 'react-dom'
import { useAuth, useMe } from '@/auth/AuthProvider'
import { DataTable, type Col } from '@/components/DataTable'
import { FilterBar, PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/input'
import { EmptyState, LoadingRows } from '@/components/ui/states'
import { api, type Page } from '@/lib/api'
import { fmtDate, fmtDateTime, fmtMoney, titleCase, todayISO } from '@/lib/format'
import { fieldErrors, useAction, useDebounced } from '@/lib/hooks'
import { D, isDecimalInput } from '@/lib/money'
import { cn } from '@/lib/utils'

interface Customer { id: number; name: string; kind: string; code: string | null; phone: string; credit_limit: string; balance: string; available_credit: string; notes: string; is_active: boolean }
interface Entry { id: number; kind: string; kind_label: string; amount: string; balance_after: string; receipt_no: string | null; outlet_name: string | null; method: string; reference: string; note: string; created_by_name: string; created_at: string }
interface Ledger { customer: Customer; opening_balance: string; closing_balance: string; entries: Entry[] }

export function CustomersPage() {
  const [search, setSearch] = React.useState('')
  const [owing, setOwing] = React.useState('')
  const [page, setPage] = React.useState(1)
  const [editing, setEditing] = React.useState<Customer | 'new' | null>(null)
  const [ledger, setLedger] = React.useState<Customer | null>(null)
  const q = useDebounced(search)
  React.useEffect(() => setPage(1), [q, owing])
  const list = useQuery({ queryKey: ['customers', q, owing, page], queryFn: () => api<Page<Customer>>('customers/', { query: { search: q, owing, page, ordering: owing ? '-balance' : 'name' } }), placeholderData: keepPreviousData })
  const cols: Col<Customer>[] = [
    { id: 'n', header: 'Customer', cell: (c) => <div><p className="font-medium">{c.name} {!c.is_active && <Badge>Closed</Badge>}</p><p className="text-[12px] text-muted-foreground">{[titleCase(c.kind), c.code, c.phone].filter(Boolean).join(' · ')}</p></div> },
    { id: 'l', header: 'Credit limit', align: 'right', hideBelow: 'sm', cell: (c) => fmtMoney(c.credit_limit) },
    { id: 'b', header: 'Owes', align: 'right', cell: (c) => <span className={cn(D(c.balance).gt(0) && 'font-semibold', D(c.balance).gt(c.credit_limit) && 'text-destructive')}>{fmtMoney(c.balance)}</span> },
    { id: 'x', header: '', className: 'w-24 text-right', cell: (c) => <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setEditing(c) }}>Edit</Button> },
  ]
  return (
    <>
      <PageHeader title="Customers" description="Students and staff who buy on credit: balances, statements and payments." actions={<Button onClick={() => setEditing('new')}><Plus /> Add customer</Button>} />
      <FilterBar>
        <Field label="Search" htmlFor="cs" className="w-64"><Input id="cs" data-scan="native" placeholder="Name, roll number or phone" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
        <Field label="Show" htmlFor="co" className="w-44"><Select id="co" value={owing} onChange={(e) => setOwing(e.target.value)}><option value="">Everyone</option><option value="1">Owing money</option></Select></Field>
      </FilterBar>
      <Card>
        <DataTable columns={cols} data={list.data?.results} rowKey={(c) => c.id} loading={list.isPending} error={list.error} onRetry={() => list.refetch()}
          onRowClick={setLedger} page={page} total={list.data?.count} onPageChange={setPage}
          empty={<EmptyState icon={<Users />} title="No customers found" action={<Button onClick={() => setEditing('new')}><Plus /> Add customer</Button>} />} />
      </Card>
      {editing && <CustomerDialog customer={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {ledger && <LedgerDialog customer={ledger} onClose={() => setLedger(null)} />}
    </>
  )
}

function CustomerDialog({ customer, onClose }: { customer: Customer | null; onClose: () => void }) {
  const [form, setForm] = React.useState({ name: customer?.name ?? '', kind: customer?.kind ?? 'student', code: customer?.code ?? '', phone: customer?.phone ?? '', credit_limit: customer?.credit_limit ?? '0', notes: customer?.notes ?? '', is_active: customer?.is_active ?? true })
  const save = useAction(() => (customer ? api(`customers/${customer.id}/`, { method: 'PATCH', body: form }) : api('customers/', { method: 'POST', body: form })), { success: 'Customer saved', invalidate: [['customers']], onSuccess: onClose })
  const errs = fieldErrors(save.error)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={customer ? `Edit ${customer.name}` : 'Add customer'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="cust-form" loading={save.isPending}>Save</Button></>}>
        <form id="cust-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined) }}>
          <Field label="Name" htmlFor="cn" error={errs.name} className="sm:col-span-2" required><Input id="cn" autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Type" htmlFor="ck"><Select id="ck" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="student">Student</option><option value="staff">Staff</option><option value="other">Other</option></Select></Field>
          <Field label="Roll / employee no." htmlFor="cc" error={errs.code} hint="Can be scanned from an ID card."><Input id="cc" data-scan="native" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></Field>
          <Field label="Phone" htmlFor="cp"><Input id="cp" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
          <Field label="Credit limit (Rs)" htmlFor="cl" error={errs.credit_limit} hint="0 = cannot buy on credit."><Input id="cl" className="num" inputMode="decimal" value={form.credit_limit} onChange={(e) => isDecimalInput(e.target.value) && setForm({ ...form, credit_limit: e.target.value })} /></Field>
          <Field label="Notes" htmlFor="cno" className="sm:col-span-2"><Textarea id="cno" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          <Checkbox label="Account open" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
        </form>
      </DialogContent>
    </Dialog>
  )
}

function LedgerDialog({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const me = useMe()
  const { settings } = useAuth()
  const [from, setFrom] = React.useState('')
  const [to, setTo] = React.useState('')
  const [paying, setPaying] = React.useState(false)
  const [printing, setPrinting] = React.useState(false)
  const q = useQuery({ queryKey: ['customer-ledger', customer.id, from, to], queryFn: () => api<Ledger>(`customers/${customer.id}/ledger/`, { query: { date_from: from, date_to: to } }) })
  const [pay, setPay] = React.useState({ amount: '', method: 'cash', reference: '', outlet: me.outlets[0]?.id ?? '' })
  const record = useAction(() => api(`customers/${customer.id}/payment/`, { method: 'POST', body: pay }), {
    success: 'Payment recorded', invalidate: [['customer-ledger', customer.id], ['customers']], onSuccess: () => { setPaying(false); setPay({ ...pay, amount: '', reference: '' }) },
  })
  React.useEffect(() => {
    if (!printing) return
    requestAnimationFrame(() => requestAnimationFrame(() => { window.print(); setPrinting(false) }))
  }, [printing])
  const data = q.data
  const statement = data && (
    <div className="statement bg-white p-8 text-[12px] text-black">
      <h1 className="text-lg font-bold">{settings?.business_name}</h1>
      <p>Customer statement · {data.customer.name}{data.customer.code ? ` (${data.customer.code})` : ''}</p>
      <p>{from || to ? `${from ? fmtDate(from) : 'Start'} – ${to ? fmtDate(to) : 'today'}` : 'All transactions'} · printed {fmtDateTime(new Date().toISOString())}</p>
      <table className="mt-4 w-full border-collapse">
        <thead><tr className="border-b border-black text-left"><th className="py-1">Date</th><th>Details</th><th className="text-right">Charged</th><th className="text-right">Paid / credited</th><th className="text-right">Balance</th></tr></thead>
        <tbody>
          <tr><td className="py-1" colSpan={4}>Opening balance</td><td className="num text-right">{fmtMoney(data.opening_balance, { symbol: false })}</td></tr>
          {data.entries.map((e) => (
            <tr key={e.id} className="border-b border-gray-300">
              <td className="py-1">{fmtDate(e.created_at)}</td><td>{e.kind_label}{e.receipt_no ? ` · ${e.receipt_no}` : ''}{e.reference ? ` · ${e.reference}` : ''}</td>
              <td className="num text-right">{D(e.amount).gt(0) ? fmtMoney(e.amount, { symbol: false }) : ''}</td>
              <td className="num text-right">{D(e.amount).lt(0) ? fmtMoney(D(e.amount).abs(), { symbol: false }) : ''}</td>
              <td className="num text-right">{fmtMoney(e.balance_after, { symbol: false })}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-right text-sm font-bold">Amount owed: {fmtMoney(data.closing_balance)}</p>
    </div>
  )
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="xl" title={customer.name} description={`Owes ${fmtMoney(data?.customer.balance ?? customer.balance)} · limit ${fmtMoney(customer.credit_limit)}`}
        footer={<><Button variant="secondary" disabled={!data} onClick={() => setPrinting(true)}><Printer /> Print statement</Button><Button onClick={() => setPaying(true)}>Record payment</Button></>}>
        <FilterBar>
          <Field label="From" htmlFor="lf"><Input id="lf" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To" htmlFor="lt"><Input id="lt" type="date" value={to} max={todayISO()} onChange={(e) => setTo(e.target.value)} /></Field>
        </FilterBar>
        {paying && (
          <form className="mb-4 grid gap-3 rounded-md border border-border p-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); record.mutate(undefined) }}>
            <Field label="Amount received (Rs)" htmlFor="pa"><Input id="pa" autoFocus className="num" inputMode="decimal" value={pay.amount} onChange={(e) => isDecimalInput(e.target.value) && setPay({ ...pay, amount: e.target.value })} /></Field>
            <Field label="Method" htmlFor="pm"><Select id="pm" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}><option value="cash">Cash</option><option value="bank">Bank transfer</option><option value="wallet">Mobile wallet</option><option value="card">Card</option></Select></Field>
            <Field label="Reference" htmlFor="pr"><Input id="pr" value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></Field>
            <div className="flex items-end gap-2"><Button type="submit" disabled={!D(pay.amount).gt(0)} loading={record.isPending}>Save</Button><Button variant="ghost" onClick={() => setPaying(false)}>Cancel</Button></div>
            <p className="text-[12px] text-muted-foreground sm:col-span-4">A payment reduces what the customer owes. It is not a sale.</p>
          </form>
        )}
        {q.isPending ? <LoadingRows /> : !data?.entries.length ? <EmptyState title="No transactions in this period" /> : (
          <table className="w-full text-sm">
            <thead><tr className="border-b border-border text-left text-[12px] uppercase text-muted-foreground"><th className="py-2">When</th><th>Details</th><th>By</th><th className="text-right">Amount</th><th className="text-right">Balance</th></tr></thead>
            <tbody>
              <tr className="border-b border-border text-muted-foreground"><td className="py-1.5" colSpan={4}>Opening balance</td><td className="num text-right">{fmtMoney(data.opening_balance)}</td></tr>
              {data.entries.map((e) => (
                <tr key={e.id} className="border-b border-border">
                  <td className="num py-1.5 whitespace-nowrap">{fmtDateTime(e.created_at)}</td>
                  <td>{e.kind_label}{e.receipt_no ? ` · ${e.receipt_no}` : ''}{e.reference ? ` · ${e.reference}` : ''}{e.outlet_name ? <span className="text-muted-foreground"> · {e.outlet_name}</span> : null}</td>
                  <td className="text-muted-foreground">{e.created_by_name}</td>
                  <td className={cn('num text-right', D(e.amount).lt(0) && 'text-primary')}>{D(e.amount).gt(0) ? '+' : '−'}{fmtMoney(D(e.amount).abs(), { symbol: false })}</td>
                  <td className="num text-right font-medium">{fmtMoney(e.balance_after)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {printing && statement && createPortal(<div className="print-area hidden print:block"><style>{'@page { size: A4; margin: 12mm }'}</style>{statement}</div>, document.body)}
      </DialogContent>
    </Dialog>
  )
}
