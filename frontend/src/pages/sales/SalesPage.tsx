import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Receipt } from 'lucide-react'
import * as React from 'react'
import { useSearchParams } from 'react-router'
import { useMe } from '@/auth/AuthProvider'
import { DataTable, type Col } from '@/components/DataTable'
import { FilterBar, PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field, Input, Select } from '@/components/ui/input'
import { EmptyState, ErrorState, LoadingRows } from '@/components/ui/states'
import { api, type Page } from '@/lib/api'
import { fmtDateTime, fmtMoney, fmtQty, titleCase } from '@/lib/format'
import { useDebounced } from '@/lib/hooks'
import { D } from '@/lib/money'

interface SaleRow {
  id: string
  receipt_no: string
  status: string
  outlet_name: string
  terminal_code: string
  cashier_name: string
  customer_name: string | null
  sold_at: string
  total: string
  discount_total: string
  is_offline: boolean
  price_flag: boolean
  discount_flag: boolean
  item_count: number
  cost_total?: string
}

interface SaleDetail extends SaleRow {
  subtotal: string
  tax_total: string
  cash_tendered: string
  change_given: string
  note: string
  void_reason: string
  voided_by_name: string | null
  created_at: string
  items: { id: number; product_name: string; quantity: string; unit_price: string; expected_price: string; line_discount: string; cart_discount_share: string; line_total: string; refunded_quantity: string; unit_cost?: string; cost_total?: string }[]
  payments: { method: string; amount: string; reference: string }[]
  refunds: { id: string; total: string; method: string; reason: string; created_at: string; created_by_name: string; approved_by_name: string | null }[]
}

export function SalesPage() {
  const me = useMe()
  const [params] = useSearchParams()
  const [search, setSearch] = React.useState(params.get('receipt') ?? '')
  const [outlet, setOutlet] = React.useState('')
  const [status, setStatus] = React.useState('')
  const [flag, setFlag] = React.useState('')
  const [from, setFrom] = React.useState('')
  const [to, setTo] = React.useState('')
  const [page, setPage] = React.useState(1)
  const [open, setOpen] = React.useState<string | null>(null)
  const q = useDebounced(search)
  React.useEffect(() => setPage(1), [q, outlet, status, flag, from, to])
  const list = useQuery({
    queryKey: ['sales', q, outlet, status, flag, from, to, page],
    queryFn: () => api<Page<SaleRow>>('sales/', { query: { search: q, outlet, status, page, price_flag: flag === 'price' ? true : '', is_offline: flag === 'offline' ? true : '',
      sold_at__gte: from ? `${from}T00:00:00+05:00` : '', sold_at__lt: to ? `${to}T23:59:59.999+05:00` : '' } }),
    placeholderData: keepPreviousData,
  })
  const cols: Col<SaleRow>[] = [
    { id: 'r', header: 'Receipt', cell: (s) => <span className="font-mono text-[13px]">{s.receipt_no}</span> },
    { id: 'w', header: 'When', cell: (s) => <span className="num whitespace-nowrap">{fmtDateTime(s.sold_at)}</span> },
    { id: 'o', header: 'Outlet', hideBelow: 'lg', cell: (s) => s.outlet_name },
    { id: 'c', header: 'Cashier', hideBelow: 'md', cell: (s) => s.cashier_name },
    { id: 'cu', header: 'Customer', hideBelow: 'lg', cell: (s) => s.customer_name ?? '—' },
    { id: 'f', header: 'Notes', hideBelow: 'sm', cell: (s) => (
      <div className="flex flex-wrap gap-1">
        {s.status === 'voided' && <Badge tone="danger">Voided</Badge>}
        {s.is_offline && <Badge>Offline</Badge>}
        {s.price_flag && <Badge tone="warning">Price differs</Badge>}
        {s.discount_flag && <Badge tone="warning">Discount over limit</Badge>}
      </div>
    ) },
    { id: 't', header: 'Total', align: 'right', cell: (s) => <span className={s.status === 'voided' ? 'text-muted-foreground line-through' : 'font-medium'}>{fmtMoney(s.total)}</span> },
  ]
  return (
    <>
      <PageHeader title="Sales" description="Every receipt, with voids, refunds and anything flagged for review." />
      <FilterBar>
        <Field label="Search" htmlFor="ss" className="w-52"><Input id="ss" placeholder="Receipt or customer" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
        {me.outlets.length > 1 && <Field label="Outlet" htmlFor="so" className="w-44"><Select id="so" value={outlet} onChange={(e) => setOutlet(e.target.value)}><option value="">All outlets</option>{me.outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field>}
        <Field label="Status" htmlFor="sst" className="w-36"><Select id="sst" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="completed">Completed</option><option value="voided">Voided</option></Select></Field>
        <Field label="Flag" htmlFor="sf" className="w-40"><Select id="sf" value={flag} onChange={(e) => setFlag(e.target.value)}><option value="">Any</option><option value="price">Price differs</option><option value="offline">Sold offline</option></Select></Field>
        <Field label="From" htmlFor="sfr"><Input id="sfr" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To" htmlFor="sto"><Input id="sto" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </FilterBar>
      <Card>
        <DataTable columns={cols} data={list.data?.results} rowKey={(s) => s.id} loading={list.isPending} error={list.error} onRetry={() => list.refetch()}
          onRowClick={(s) => setOpen(s.id)} page={page} total={list.data?.count} onPageChange={setPage} dense
          empty={<EmptyState icon={<Receipt />} title="No sales found" message="Try a wider date range." />} />
      </Card>
      {open && <SaleDetailDialog id={open} onClose={() => setOpen(null)} />}
    </>
  )
}

function SaleDetailDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const me = useMe()
  const q = useQuery({ queryKey: ['sale', id], queryFn: () => api<SaleDetail>(`sales/${id}/`) })
  const s = q.data
  const seeCost = me.permissions.see_cost
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="xl" title={s ? `Receipt ${s.receipt_no}` : 'Sale'} description={s ? `${fmtDateTime(s.sold_at)} · ${s.outlet_name} · ${s.terminal_code} · ${s.cashier_name}${s.customer_name ? ` · ${s.customer_name}` : ''}` : undefined}>
        {q.isPending ? <LoadingRows /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : s && (
          <div className="grid gap-4">
            {s.status === 'voided' && <p className="rounded-md bg-destructive-soft px-3 py-2 text-sm text-destructive-soft-foreground">Voided by {s.voided_by_name}: {s.void_reason}</p>}
            <table className="w-full text-sm">
              <thead><tr className="border-b border-border text-left text-[12px] uppercase text-muted-foreground">
                <th className="py-2">Item</th><th className="text-right">Qty</th><th className="text-right">Price</th><th className="text-right">Discount</th><th className="text-right">Total</th>{seeCost && <th className="text-right">Cost</th>}
              </tr></thead>
              <tbody>
                {s.items.map((i) => (
                  <tr key={i.id} className="border-b border-border">
                    <td className="py-1.5">{i.product_name}{D(i.refunded_quantity).gt(0) && <span className="ml-2 text-[12px] text-muted-foreground">{fmtQty(i.refunded_quantity)} refunded</span>}
                      {i.unit_price !== i.expected_price && <span className="ml-2"><Badge tone="warning">price list {fmtMoney(i.expected_price, { symbol: false })}</Badge></span>}</td>
                    <td className="num text-right">{fmtQty(i.quantity)}</td>
                    <td className="num text-right">{fmtMoney(i.unit_price, { symbol: false })}</td>
                    <td className="num text-right">{fmtMoney(D(i.line_discount).plus(i.cart_discount_share), { symbol: false })}</td>
                    <td className="num text-right">{fmtMoney(i.line_total, { symbol: false })}</td>
                    {seeCost && <td className="num text-right text-muted-foreground">{fmtMoney(i.cost_total, { symbol: false })}</td>}
                  </tr>
                ))}
              </tbody>
              <tfoot className="font-semibold">
                <tr><td colSpan={4} className="py-2 text-right">Total</td><td className="num text-right">{fmtMoney(s.total)}</td>{seeCost && <td className="num text-right text-muted-foreground">{fmtMoney(s.cost_total)}</td>}</tr>
              </tfoot>
            </table>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="mb-1 text-[12px] font-semibold uppercase text-muted-foreground">Payments</p>
                {s.payments.map((p, i) => <p key={i} className="flex justify-between text-sm"><span>{titleCase(p.method)}{p.reference ? ` · ${p.reference}` : ''}</span><span className="num">{fmtMoney(p.amount)}</span></p>)}
                {D(s.change_given).gt(0) && <p className="flex justify-between text-sm text-muted-foreground"><span>Change given</span><span className="num">{fmtMoney(s.change_given)}</span></p>}
              </div>
              <div>
                <p className="mb-1 text-[12px] font-semibold uppercase text-muted-foreground">Refunds</p>
                {s.refunds.length === 0 ? <p className="text-sm text-muted-foreground">None</p> : s.refunds.map((r) => (
                  <p key={r.id} className="text-sm"><span className="num font-medium">{fmtMoney(r.total)}</span> {titleCase(r.method)} · {fmtDateTime(r.created_at)} · {r.created_by_name}{r.approved_by_name ? ` (approved by ${r.approved_by_name})` : ''} — {r.reason}</p>
                ))}
              </div>
            </div>
            {s.note && <p className="text-sm text-muted-foreground">Note: {s.note}</p>}
            {s.is_offline && <p className="text-[12px] text-muted-foreground">Sold offline at {fmtDateTime(s.sold_at)}, received {fmtDateTime(s.created_at)}.</p>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
