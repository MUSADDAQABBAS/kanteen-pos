import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Paperclip, Plus, Wallet } from 'lucide-react'
import * as React from 'react'
import { useMe } from '@/auth/AuthProvider'
import { DataTable, type Col } from '@/components/DataTable'
import { FilterBar, PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field, Input, Select } from '@/components/ui/input'
import { Alert, EmptyState } from '@/components/ui/states'
import { api, type Page } from '@/lib/api'
import { fmtDate, fmtMoney, todayISO } from '@/lib/format'
import { fieldErrors, useAction } from '@/lib/hooks'
import { isDecimalInput } from '@/lib/money'

interface ExpenseCategory { id: number; name: string; is_active: boolean }
interface Expense {
  id: number; outlet: number; outlet_name: string; category: number; category_name: string; expense_date: string
  amount: string; description: string; payee: string; payment_method: string; receipt: string | null
  is_void: boolean; void_reason: string; created_by_name: string; created_at: string
}

function useExpenseCategories() {
  return useQuery({ queryKey: ['expense-categories'], queryFn: () => api<ExpenseCategory[]>('expense-categories/') })
}

export function ExpensesPage() {
  const me = useMe()
  const cats = useExpenseCategories()
  const [outlet, setOutlet] = React.useState('')
  const [category, setCategory] = React.useState('')
  const [from, setFrom] = React.useState(todayISO(-30))
  const [to, setTo] = React.useState(todayISO())
  const [page, setPage] = React.useState(1)
  const [editing, setEditing] = React.useState<Expense | 'new' | null>(null)
  const [catsOpen, setCatsOpen] = React.useState(false)
  React.useEffect(() => setPage(1), [outlet, category, from, to])
  const list = useQuery({
    queryKey: ['expenses', outlet, category, from, to, page],
    queryFn: () => api<Page<Expense> & { total: string }>('expenses/', { query: { outlet, category, expense_date__gte: from, expense_date__lte: to, page } }),
    placeholderData: keepPreviousData,
  })
  const cols: Col<Expense>[] = [
    { id: 'd', header: 'Date', cell: (e) => <span className="num whitespace-nowrap">{fmtDate(e.expense_date)}</span> },
    { id: 'c', header: 'Category', cell: (e) => e.category_name },
    { id: 'de', header: 'Description', cell: (e) => <span>{e.description}{e.payee ? <span className="text-muted-foreground"> · {e.payee}</span> : null} {e.receipt && <Paperclip className="ml-1 inline size-3.5 text-muted-foreground" aria-label="Receipt attached" />}</span> },
    { id: 'o', header: 'Outlet', hideBelow: 'md', cell: (e) => e.outlet_name },
    { id: 's', header: '', hideBelow: 'sm', cell: (e) => (e.is_void ? <Badge tone="danger">Void</Badge> : null) },
    { id: 'a', header: 'Amount', align: 'right', cell: (e) => <span className={e.is_void ? 'text-muted-foreground line-through' : 'font-medium'}>{fmtMoney(e.amount)}</span> },
  ]
  return (
    <>
      <PageHeader title="Expenses" description="Running costs such as gas, wages and repairs. Stock and ingredient purchases are recorded under Purchases, not here."
        actions={<><Button variant="secondary" onClick={() => setCatsOpen(true)}>Categories</Button><Button onClick={() => setEditing('new')} disabled={!cats.data?.length}><Plus /> Add expense</Button></>} />
      {cats.data?.length === 0 && <Alert tone="warning" className="mb-3">Add an expense category first (for example Gas, Wages, Repairs).</Alert>}
      <FilterBar>
        {me.outlets.length > 1 && <Field label="Outlet" htmlFor="eo" className="w-44"><Select id="eo" value={outlet} onChange={(e) => setOutlet(e.target.value)}><option value="">All outlets</option>{me.outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field>}
        <Field label="Category" htmlFor="ec" className="w-44"><Select id="ec" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label="From" htmlFor="ef"><Input id="ef" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To" htmlFor="et"><Input id="et" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        {list.data && <p className="ml-auto self-center text-sm">Total <span className="num text-lg font-semibold">{fmtMoney(list.data.total)}</span></p>}
      </FilterBar>
      <Card>
        <DataTable columns={cols} data={list.data?.results} rowKey={(e) => e.id} loading={list.isPending} error={list.error} onRetry={() => list.refetch()}
          onRowClick={setEditing} page={page} total={list.data?.count} onPageChange={setPage}
          empty={<EmptyState icon={<Wallet />} title="No expenses in this period" />} />
      </Card>
      {editing && cats.data && <ExpenseDialog expense={editing === 'new' ? null : editing} categories={cats.data} onClose={() => setEditing(null)} />}
      {catsOpen && <CategoriesDialog onClose={() => setCatsOpen(false)} />}
    </>
  )
}

function ExpenseDialog({ expense, categories, onClose }: { expense: Expense | null; categories: ExpenseCategory[]; onClose: () => void }) {
  const me = useMe()
  const [form, setForm] = React.useState({
    outlet: expense?.outlet ?? me.outlets[0]?.id ?? 0, category: expense?.category ?? categories.find((c) => c.is_active)?.id ?? 0,
    expense_date: expense?.expense_date ?? todayISO(), amount: expense?.amount ?? '', description: expense?.description ?? '',
    payee: expense?.payee ?? '', payment_method: expense?.payment_method ?? 'cash',
  })
  const [file, setFile] = React.useState<File | null>(null)
  const [voidReason, setVoidReason] = React.useState('')
  const save = useAction(() => {
    const fd = new FormData()
    Object.entries(form).forEach(([k, v]) => fd.append(k, String(v)))
    if (file) fd.append('receipt', file)
    return expense ? api(`expenses/${expense.id}/`, { method: 'PATCH', body: fd }) : api('expenses/', { method: 'POST', body: fd })
  }, { success: 'Expense saved', invalidate: [['expenses']], onSuccess: onClose })
  const voidIt = useAction(() => api(`expenses/${expense!.id}/void/`, { method: 'POST', body: { reason: voidReason } }), { success: 'Expense voided', invalidate: [['expenses']], onSuccess: onClose })
  const errs = fieldErrors(save.error)
  const ro = !!expense?.is_void
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={expense ? 'Expense' : 'Add expense'} footer={!ro && <><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="exp-form" loading={save.isPending}>Save</Button></>}>
        {ro && <Alert tone="danger" className="mb-3">Voided: {expense?.void_reason}</Alert>}
        <form id="exp-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined) }}>
          <fieldset disabled={ro} className="contents">
            {me.outlets.length > 1 && <Field label="Outlet" htmlFor="x-o"><Select id="x-o" value={form.outlet} onChange={(e) => setForm({ ...form, outlet: Number(e.target.value) })}>{me.outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field>}
            <Field label="Category" htmlFor="x-c"><Select id="x-c" value={form.category} onChange={(e) => setForm({ ...form, category: Number(e.target.value) })}>{categories.filter((c) => c.is_active || c.id === form.category).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
            <Field label="Date" htmlFor="x-d" error={errs.expense_date}><Input id="x-d" type="date" max={todayISO()} value={form.expense_date} onChange={(e) => setForm({ ...form, expense_date: e.target.value })} /></Field>
            <Field label="Amount (Rs)" htmlFor="x-a" error={errs.amount}><Input id="x-a" autoFocus className="num" inputMode="decimal" value={form.amount} onChange={(e) => isDecimalInput(e.target.value) && setForm({ ...form, amount: e.target.value })} /></Field>
            <Field label="Description" htmlFor="x-de" error={errs.description} className="sm:col-span-2"><Input id="x-de" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
            <Field label="Paid to" htmlFor="x-p"><Input id="x-p" value={form.payee} onChange={(e) => setForm({ ...form, payee: e.target.value })} /></Field>
            <Field label="Paid by" htmlFor="x-m"><Select id="x-m" value={form.payment_method} onChange={(e) => setForm({ ...form, payment_method: e.target.value })}><option value="cash">Cash</option><option value="bank">Bank transfer</option><option value="card">Card</option><option value="wallet">Mobile wallet</option><option value="cheque">Cheque</option></Select></Field>
            <Field label="Receipt photo or PDF" htmlFor="x-r" hint="JPG, PNG, WEBP or PDF, up to 5 MB." className="sm:col-span-2">
              <Input id="x-r" type="file" accept="image/jpeg,image/png,image/webp,application/pdf,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </Field>
          </fieldset>
          {expense?.receipt && <a href={expense.receipt} target="_blank" rel="noreferrer" className="text-sm text-primary underline sm:col-span-2">Open attached receipt</a>}
        </form>
        {expense && !ro && (
          <div className="mt-4 flex items-end gap-2 border-t border-border pt-4">
            <Field label="Void with reason" htmlFor="x-v" className="flex-1"><Input id="x-v" value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="e.g. Entered twice" /></Field>
            <Button variant="destructive-soft" disabled={!voidReason.trim()} loading={voidIt.isPending} onClick={() => voidIt.mutate(undefined)}>Void expense</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function CategoriesDialog({ onClose }: { onClose: () => void }) {
  const cats = useExpenseCategories()
  const [name, setName] = React.useState('')
  const add = useAction(() => api('expense-categories/', { method: 'POST', body: { name } }), { success: 'Category added', invalidate: [['expense-categories']], onSuccess: () => setName('') })
  const toggle = useAction((c: ExpenseCategory) => api(`expense-categories/${c.id}/`, { method: 'PATCH', body: { is_active: !c.is_active } }), { invalidate: [['expense-categories']] })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm" title="Expense categories">
        <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) add.mutate(undefined) }}>
          <Input aria-label="New category" placeholder="New category" value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" loading={add.isPending}>Add</Button>
        </form>
        <ul className="divide-y divide-border">
          {cats.data?.map((c) => (
            <li key={c.id} className="flex items-center justify-between py-2 text-sm"><span className={c.is_active ? '' : 'text-muted-foreground line-through'}>{c.name}</span>
              <Button size="sm" variant="ghost" onClick={() => toggle.mutate(c)}>{c.is_active ? 'Hide' : 'Show'}</Button></li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
