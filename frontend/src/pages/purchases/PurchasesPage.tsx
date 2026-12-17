import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { PackagePlus, Truck } from 'lucide-react'
import * as React from 'react'
import { Link } from 'react-router'
import { useMe } from '@/auth/AuthProvider'
import { DataTable, type Col } from '@/components/DataTable'
import { FilterBar, PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field, Input, Select } from '@/components/ui/input'
import { EmptyState, ErrorState, LoadingRows } from '@/components/ui/states'
import { api, type Page } from '@/lib/api'
import { fmtDate, fmtDateTime, fmtMoney, fmtQty } from '@/lib/format'
import { useDebounced } from '@/lib/hooks'
import { D } from '@/lib/money'
import { useSuppliers } from '@/lib/queries'
import type { Purchase } from '@/lib/types'

export function PurchasesPage() {
  const me = useMe()
  const suppliers = useSuppliers()
  const [search, setSearch] = React.useState('')
  const [outlet, setOutlet] = React.useState('')
  const [supplier, setSupplier] = React.useState('')
  const [from, setFrom] = React.useState('')
  const [to, setTo] = React.useState('')
  const [page, setPage] = React.useState(1)
  const [open, setOpen] = React.useState<number | null>(null)
  const q = useDebounced(search)
  React.useEffect(() => setPage(1), [q, outlet, supplier, from, to])
  const list = useQuery({
    queryKey: ['purchases', q, outlet, supplier, from, to, page],
    queryFn: () => api<Page<Purchase>>('purchases/', { query: { search: q, outlet, supplier, purchase_date__gte: from, purchase_date__lte: to, page } }),
    placeholderData: keepPreviousData,
  })
  const cols: Col<Purchase>[] = [
    { id: 'date', header: 'Date', cell: (p) => <span className="num whitespace-nowrap">{fmtDate(p.purchase_date)}</span> },
    { id: 'sup', header: 'Supplier', cell: (p) => <div><p className="font-medium">{p.supplier_name}</p><p className="text-[12px] text-muted-foreground">{p.invoice_number ? `Invoice ${p.invoice_number}` : 'No invoice no.'}</p></div> },
    { id: 'outlet', header: 'Outlet', hideBelow: 'md', cell: (p) => p.outlet_name },
    { id: 'items', header: 'Items', align: 'right', hideBelow: 'sm', cell: (p) => p.item_count },
    { id: 'total', header: 'Total', align: 'right', cell: (p) => <span className="font-medium">{fmtMoney(p.total)}</span> },
    { id: 'paid', header: 'Paid', hideBelow: 'sm', cell: (p) => (D(p.paid).gte(D(p.total)) ? <Badge tone="success">Paid</Badge> : D(p.paid).gt(0) ? <Badge tone="warning">Part paid</Badge> : <Badge>On account</Badge>) },
  ]
  return (
    <>
      <PageHeader title="Purchases" description="Stock received from suppliers."
        actions={<><Button variant="secondary" asChild><Link to="/suppliers"><Truck /> Suppliers</Link></Button><Button asChild><Link to="/purchases/new"><PackagePlus /> Receive stock</Link></Button></>} />
      <FilterBar>
        <Field label="Search" htmlFor="pus" className="w-52"><Input id="pus" placeholder="Invoice or supplier" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
        {me.outlets.length > 1 && (
          <Field label="Outlet" htmlFor="puo" className="w-44"><Select id="puo" value={outlet} onChange={(e) => setOutlet(e.target.value)}><option value="">All outlets</option>{me.outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field>
        )}
        <Field label="Supplier" htmlFor="pusu" className="w-48"><Select id="pusu" value={supplier} onChange={(e) => setSupplier(e.target.value)}><option value="">All suppliers</option>{suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        <Field label="From" htmlFor="puf"><Input id="puf" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To" htmlFor="put"><Input id="put" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </FilterBar>
      <Card>
        <DataTable columns={cols} data={list.data?.results} rowKey={(p) => p.id} loading={list.isPending} error={list.error} onRetry={() => list.refetch()}
          onRowClick={(p) => setOpen(p.id)} page={page} total={list.data?.count} onPageChange={setPage}
          empty={<EmptyState icon={<PackagePlus />} title="No purchases found" message="Receive a delivery to add stock." action={<Button asChild><Link to="/purchases/new">Receive stock</Link></Button>} />} />
      </Card>
      {open && <PurchaseDetail id={open} onClose={() => setOpen(null)} />}
    </>
  )
}

function PurchaseDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const q = useQuery({ queryKey: ['purchase', id], queryFn: () => api<Purchase>(`purchases/${id}/`) })
  const p = q.data
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg" title={p ? `${p.supplier_name}${p.invoice_number ? ` · Invoice ${p.invoice_number}` : ''}` : 'Purchase'}
        description={p ? `${fmtDate(p.purchase_date)} · ${p.outlet_name} · entered by ${p.created_by_name} on ${fmtDateTime(p.created_at)}` : undefined}>
        {q.isPending ? <LoadingRows rows={4} /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : p && (
          <>
            <table className="w-full text-sm">
              <thead><tr className="border-b border-border text-[12px] uppercase text-muted-foreground"><th className="py-2 text-left">Item</th><th className="text-right">Qty</th><th className="text-right">Cost</th><th className="text-left pl-4">Expiry</th><th className="text-right">Total</th></tr></thead>
              <tbody>
                {p.items?.map((i) => (
                  <tr key={i.id} className="border-b border-border">
                    <td className="py-2">{i.product_name}</td><td className="num text-right">{fmtQty(i.quantity)} {i.unit_symbol}</td>
                    <td className="num text-right">{fmtMoney(i.unit_cost, { symbol: false })}</td><td className="num pl-4">{fmtDate(i.expiry_date)}</td>
                    <td className="num text-right">{fmtMoney(i.line_total, { symbol: false })}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="font-semibold">
                <tr><td colSpan={4} className="py-2 text-right">Total</td><td className="num text-right">{fmtMoney(p.total)}</td></tr>
                <tr className="text-muted-foreground"><td colSpan={4} className="text-right font-normal">Paid on delivery</td><td className="num text-right font-normal">{fmtMoney(p.paid)}</td></tr>
              </tfoot>
            </table>
            {p.notes && <p className="mt-3 text-sm text-muted-foreground">Notes: {p.notes}</p>}
            <p className="mt-4 text-[12px] text-muted-foreground">Received purchases cannot be edited. To correct one, return the goods to the supplier from the Suppliers page.</p>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
