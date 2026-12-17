import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Boxes, ChefHat, SlidersHorizontal } from 'lucide-react'
import * as React from 'react'
import { useSearchParams } from 'react-router'
import { useMe } from '@/auth/AuthProvider'
import { DataTable, type Col } from '@/components/DataTable'
import { FilterBar, PageHeader } from '@/components/layout/PageHeader'
import { OutletSelect } from '@/components/OutletSelect'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/misc'
import { EmptyState } from '@/components/ui/states'
import { api, type Page } from '@/lib/api'
import { fmtDateTime, fmtMoney, fmtQty } from '@/lib/format'
import { useDebounced } from '@/lib/hooks'
import { D } from '@/lib/money'
import { useCategories, useOutletChoice } from '@/lib/queries'
import type { Movement, OutletRef, Product } from '@/lib/types'
import { cn } from '@/lib/utils'
import { AdjustDialog } from './AdjustDialog'
import { CountsTab } from './CountsTab'
import { TransfersTab } from './TransfersTab'
import { ProductionDialog } from './ProductionDialog'

export function StockPage() {
  const [outlet, setOutlet, outlets] = useOutletChoice()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'levels'
  const [dialog, setDialog] = React.useState<'adjust' | 'production' | null>(null)
  if (!outlet) return <EmptyState title="No outlet assigned" message="Ask the owner to give you access to an outlet." />
  return (
    <>
      <PageHeader title="Stock" description="Quantities, movements, waste and daily prepared items."
        actions={<>
          <Button variant="secondary" onClick={() => setDialog('production')}><ChefHat /> Quantity prepared</Button>
          <Button onClick={() => setDialog('adjust')}><SlidersHorizontal /> Change stock</Button>
        </>} />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <TabsList><TabsTrigger value="levels">Levels</TabsTrigger><TabsTrigger value="movements">Movement history</TabsTrigger><TabsTrigger value="counts">Counts</TabsTrigger><TabsTrigger value="transfers">Transfers</TabsTrigger></TabsList>
          <OutletSelect value={outlet.id} onChange={setOutlet} outlets={outlets} />
        </div>
        <TabsContent value="levels"><Levels outlet={outlet} /></TabsContent>
        <TabsContent value="movements"><Movements outlet={outlet} /></TabsContent>
        <TabsContent value="counts"><CountsTab outlet={outlet} /></TabsContent>
        <TabsContent value="transfers"><TransfersTab outlet={outlet} /></TabsContent>
      </Tabs>
      {dialog === 'adjust' && <AdjustDialog outlet={outlet} onClose={() => setDialog(null)} />}
      {dialog === 'production' && <ProductionDialog outlet={outlet} onClose={() => setDialog(null)} />}
    </>
  )
}

function Levels({ outlet }: { outlet: OutletRef }) {
  const me = useMe()
  const categories = useCategories()
  const [search, setSearch] = React.useState('')
  const [category, setCategory] = React.useState('')
  const [low, setLow] = React.useState('')
  const [ordering, setOrdering] = React.useState('name')
  const [page, setPage] = React.useState(1)
  const [adjust, setAdjust] = React.useState<Product | null>(null)
  const q = useDebounced(search)
  React.useEffect(() => setPage(1), [q, category, low, outlet.id])
  const list = useQuery({
    queryKey: ['stock', outlet.id, q, category, low, ordering, page],
    queryFn: () => api<Page<Product>>('products/', { query: { outlet: outlet.id, track_stock: true, is_active: true, q, category, low, ordering, page } }),
    placeholderData: keepPreviousData,
  })
  const status = (p: Product) => {
    const qty = D(p.stock_quantity)
    if (qty.isNegative()) return <Badge tone="danger">Below zero · count</Badge>
    if (qty.lte(D(p.reorder_level))) return <Badge tone="warning">Low</Badge>
    if (p.needs_count) return <Badge tone="warning">Count needed</Badge>
    return <Badge tone="success">OK</Badge>
  }
  const cols: Col<Product>[] = [
    { id: 'name', header: 'Product', sortKey: 'name', cell: (p) => <div><p className="font-medium">{p.name}</p><p className="text-[12px] text-muted-foreground">{p.category_name ?? 'No category'}</p></div> },
    { id: 'qty', header: 'In stock', align: 'right', sortKey: 'stock_quantity', cell: (p) => <span className={cn(D(p.stock_quantity).isNegative() && 'font-semibold text-destructive')}>{fmtQty(p.stock_quantity)} <span className="text-muted-foreground">{p.unit_symbol}</span></span> },
    { id: 'reorder', header: 'Reorder at', align: 'right', hideBelow: 'md', cell: (p) => fmtQty(p.reorder_level) },
    ...(me.permissions.see_cost ? [
      { id: 'avg', header: 'Avg cost', align: 'right' as const, hideBelow: 'lg' as const, cell: (p: Product) => fmtMoney(p.avg_cost ?? '0') },
      { id: 'val', header: 'Value', align: 'right' as const, hideBelow: 'sm' as const, cell: (p: Product) => fmtMoney(D(p.stock_quantity).times(D(p.avg_cost)).toDecimalPlaces(2)) },
    ] : []),
    { id: 'status', header: 'Status', cell: status },
    { id: 'act', header: '', className: 'w-10', cell: (p) => <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setAdjust(p) }}>Change</Button> },
  ]
  return (
    <>
      <FilterBar>
        <Field label="Search" htmlFor="ss" className="w-64"><Input id="ss" data-scan="native" placeholder="Name, SKU or barcode" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
        <Field label="Category" htmlFor="sc" className="w-44">
          <Select id="sc" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Show" htmlFor="sl" className="w-44">
          <Select id="sl" value={low} onChange={(e) => setLow(e.target.value)}><option value="">All items</option><option value="1">Low stock only</option></Select>
        </Field>
      </FilterBar>
      <Card>
        <DataTable columns={cols} data={list.data?.results} rowKey={(p) => p.id} loading={list.isPending} error={list.error} onRetry={() => list.refetch()}
          ordering={ordering} onOrderingChange={setOrdering} page={page} total={list.data?.count} onPageChange={setPage}
          empty={<EmptyState icon={<Boxes />} title={low ? 'Nothing is low on stock' : 'No stocked products'} message={low ? 'Every item is above its reorder level.' : 'Receive a purchase or add opening stock to start.'} />} />
      </Card>
      {adjust && <AdjustDialog outlet={outlet} product={adjust} onClose={() => setAdjust(null)} />}
    </>
  )
}

const KINDS: [string, string][] = [
  ['', 'All movements'], ['purchase', 'Purchases'], ['sale', 'Sales'], ['refund', 'Refunds'], ['waste', 'Waste'],
  ['adjustment', 'Adjustments'], ['opening', 'Opening stock'], ['count', 'Stock counts'], ['production', 'Prepared'],
  ['usage', 'Ingredient usage'], ['transfer_in,transfer_out', 'Transfers'], ['supplier_return', 'Returns to supplier'], ['sale_void', 'Voided sales'],
]

function Movements({ outlet }: { outlet: OutletRef }) {
  const me = useMe()
  const [kind, setKind] = React.useState('')
  const [search, setSearch] = React.useState('')
  const [from, setFrom] = React.useState('')
  const [to, setTo] = React.useState('')
  const [page, setPage] = React.useState(1)
  const q = useDebounced(search)
  React.useEffect(() => setPage(1), [q, kind, from, to, outlet.id])
  const list = useQuery({
    queryKey: ['movements', outlet.id, q, kind, from, to, page],
    queryFn: () => api<Page<Movement>>('stock/movements/', { query: {
      outlet: outlet.id, search: q, page, ...(kind.includes(',') ? { kind__in: kind } : { kind }),
      created_at__gte: from ? `${from}T00:00:00+05:00` : '', created_at__lt: to ? `${to}T23:59:59.999+05:00` : '',
    } }),
    placeholderData: keepPreviousData,
  })
  const cols: Col<Movement>[] = [
    { id: 'when', header: 'When', cell: (m) => <span className="num whitespace-nowrap">{fmtDateTime(m.created_at)}</span> },
    { id: 'product', header: 'Product', cell: (m) => <span className="font-medium">{m.product_name}</span> },
    { id: 'kind', header: 'Type', cell: (m) => m.kind_label },
    { id: 'qty', header: 'Change', align: 'right', cell: (m) => <span className={cn('font-medium', D(m.quantity).isNegative() ? 'text-foreground' : 'text-primary')}>{D(m.quantity).isPositive() ? '+' : ''}{fmtQty(m.quantity)}</span> },
    { id: 'bal', header: 'Balance', align: 'right', hideBelow: 'sm', cell: (m) => fmtQty(m.balance_after) },
    ...(me.permissions.see_cost ? [{ id: 'value', header: 'Value', align: 'right' as const, hideBelow: 'md' as const, cell: (m: Movement) => fmtMoney(m.value) }] : []),
    { id: 'reason', header: 'Reason / reference', hideBelow: 'lg', cell: (m) => <span className="line-clamp-1 text-muted-foreground">{m.reason || (m.reference_type ? `${m.reference_type} ${m.reference_id}` : '—')}</span> },
    { id: 'by', header: 'By', hideBelow: 'lg', cell: (m) => m.user_name ?? '—' },
  ]
  return (
    <>
      <FilterBar>
        <Field label="Search" htmlFor="ms" className="w-56"><Input id="ms" placeholder="Product or reason" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
        <Field label="Type" htmlFor="mk" className="w-48"><Select id="mk" value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        <Field label="From" htmlFor="mf"><Input id="mf" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To" htmlFor="mt"><Input id="mt" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </FilterBar>
      <Card>
        <DataTable columns={cols} data={list.data?.results} rowKey={(m) => m.id} loading={list.isPending} error={list.error} onRetry={() => list.refetch()} dense
          page={page} total={list.data?.count} onPageChange={setPage} empty={<EmptyState title="No movements" message="Nothing matches these filters." />} />
      </Card>
    </>
  )
}
