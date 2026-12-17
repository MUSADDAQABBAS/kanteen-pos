import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Download, FileUp, Package, Plus, Printer, Tag } from 'lucide-react'
import * as React from 'react'
import { useSearchParams } from 'react-router'
import { useMe } from '@/auth/AuthProvider'
import { DataTable, type Col } from '@/components/DataTable'
import { FilterBar, PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/misc'
import { EmptyState } from '@/components/ui/states'
import { api, download, errorMessage, type Page } from '@/lib/api'
import { fmtMoney, titleCase } from '@/lib/format'
import { useDebounced } from '@/lib/hooks'
import { useCategories } from '@/lib/queries'
import type { Product } from '@/lib/types'
import { toast } from 'sonner'
import { BulkPriceDialog } from './BulkPriceDialog'
import { CategoriesTab, UnitsTab } from './CategoriesTab'
import { ImportDialog } from './ImportDialog'
import { LabelsDialog } from './LabelsDialog'
import { ProductDialog } from './ProductDialog'

export function ProductsPage() {
  const me = useMe()
  const canEdit = me.permissions.manage_catalogue
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'products'
  return (
    <>
      <PageHeader title="Products" description="Everything you sell or stock, with prices and barcodes." />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <TabsList className="mb-4">
          <TabsTrigger value="products">Products</TabsTrigger>
          {canEdit && <TabsTrigger value="categories">Categories</TabsTrigger>}
          {canEdit && <TabsTrigger value="units">Units</TabsTrigger>}
        </TabsList>
        <TabsContent value="products"><ProductList canEdit={canEdit} /></TabsContent>
        {canEdit && <TabsContent value="categories"><CategoriesTab /></TabsContent>}
        {canEdit && <TabsContent value="units"><UnitsTab /></TabsContent>}
      </Tabs>
    </>
  )
}

function ProductList({ canEdit }: { canEdit: boolean }) {
  const me = useMe()
  const categories = useCategories()
  const [search, setSearch] = React.useState('')
  const [category, setCategory] = React.useState('')
  const [type, setType] = React.useState('')
  const [active, setActive] = React.useState('true')
  const [ordering, setOrdering] = React.useState('name')
  const [page, setPage] = React.useState(1)
  const [selected, setSelected] = React.useState<Map<number, Product>>(new Map())
  const [dialog, setDialog] = React.useState<'import' | 'bulk' | 'labels' | null>(null)
  const [editing, setEditing] = React.useState<Product | 'new' | null>(null)
  const q = useDebounced(search)
  React.useEffect(() => setPage(1), [q, category, type, active])
  const query = { q, category, product_type: type, is_active: active, ordering }
  const list = useQuery({
    queryKey: ['products', query, page],
    queryFn: () => api<Page<Product>>('products/', { query: { ...query, page } }),
    placeholderData: keepPreviousData,
  })
  const rows = list.data?.results
  const allOnPage = !!rows?.length && rows.every((p) => selected.has(p.id))
  const toggle = (p: Product) => setSelected((s) => { const n = new Map(s); if (n.has(p.id)) n.delete(p.id); else n.set(p.id, p); return n })
  const togglePage = () => setSelected((s) => { const n = new Map(s); rows?.forEach((p) => (allOnPage ? n.delete(p.id) : n.set(p.id, p))); return n })

  const cols: Col<Product>[] = [
    ...(canEdit ? [{
      id: 'sel', className: 'w-8',
      header: <input type="checkbox" aria-label="Select all on this page" checked={allOnPage} onChange={togglePage} className="size-4 accent-[var(--primary)]" />,
      cell: (p: Product) => <input type="checkbox" aria-label={`Select ${p.name}`} checked={selected.has(p.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(p)} className="size-4 accent-[var(--primary)]" />,
    }] : []),
    { id: 'name', header: 'Product', sortKey: 'name', cell: (p) => (
      <div className="flex items-center gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded bg-muted">
          {p.image ? <img src={p.image} alt="" className="size-full object-cover" loading="lazy" /> : <Package className="size-4 text-muted-foreground" aria-hidden />}
        </div>
        <div className="min-w-0">
          <p className="truncate font-medium">{p.name} {!p.is_active && <Badge className="ml-1">Inactive</Badge>}</p>
          <p className="truncate font-mono text-[12px] text-muted-foreground">{p.barcodes[0] ?? p.sku ?? '—'}{p.barcodes.length > 1 ? ` +${p.barcodes.length - 1}` : ''}</p>
        </div>
      </div>
    ) },
    { id: 'type', header: 'Type', hideBelow: 'sm', cell: (p) => <Badge tone={p.product_type === 'packaged' ? 'outline' : p.product_type === 'prepared' ? 'success' : 'neutral'}>{titleCase(p.product_type)}</Badge> },
    { id: 'cat', header: 'Category', hideBelow: 'md', cell: (p) => p.category_name ?? '—' },
    { id: 'price', header: 'Price', align: 'right', sortKey: 'sale_price', cell: (p) => (p.product_type === 'ingredient' ? <span className="text-muted-foreground">Not sold</span> : fmtMoney(p.sale_price)) },
    ...(me.permissions.see_cost ? [{ id: 'cost', header: 'Cost', align: 'right' as const, hideBelow: 'lg' as const, cell: (p: Product) => fmtMoney(p.cost_price) }] : []),
    { id: 'unit', header: 'Unit', hideBelow: 'lg', cell: (p) => p.unit_symbol },
  ]

  return (
    <>
      <FilterBar>
        <Field label="Search" htmlFor="ps" className="w-64"><Input id="ps" data-scan="native" placeholder="Name, SKU or scan a barcode" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
        <Field label="Category" htmlFor="pcat" className="w-44">
          <Select id="pcat" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Type" htmlFor="ptype" className="w-36">
          <Select id="ptype" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All types</option><option value="packaged">Packaged</option><option value="prepared">Prepared</option><option value="ingredient">Ingredient</option>
          </Select>
        </Field>
        <Field label="Status" htmlFor="pact" className="w-32">
          <Select id="pact" value={active} onChange={(e) => setActive(e.target.value)}>
            <option value="true">Active</option><option value="false">Inactive</option><option value="">All</option>
          </Select>
        </Field>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => download('/api/products/export/', query).catch((e) => toast.error(errorMessage(e)))}><Download /> Export CSV</Button>
          {canEdit && <Button variant="secondary" onClick={() => setDialog('import')}><FileUp /> Import CSV</Button>}
          {canEdit && <Button onClick={() => setEditing('new')}><Plus /> Add product</Button>}
        </div>
      </FilterBar>
      {selected.size > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-primary/30 bg-primary-soft px-3 py-2 text-sm text-primary-soft-foreground">
          <span className="font-medium">{selected.size} selected</span>
          <Button size="sm" variant="secondary" onClick={() => setDialog('bulk')}><Tag /> Change prices</Button>
          <Button size="sm" variant="secondary" onClick={() => setDialog('labels')}><Printer /> Print labels</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Map())}>Clear</Button>
        </div>
      )}
      <Card>
        <DataTable columns={cols} data={rows} rowKey={(p) => p.id} loading={list.isPending} error={list.error} onRetry={() => list.refetch()}
          onRowClick={canEdit ? (p) => setEditing(p) : undefined} ordering={ordering} onOrderingChange={setOrdering}
          page={page} total={list.data?.count} onPageChange={setPage}
          empty={<EmptyState icon={<Package />} title={q || category || type ? 'No products match' : 'No products yet'}
            message={q || category || type ? 'Try other filters.' : 'Add products one by one or import a CSV file.'}
            action={canEdit && !q ? <Button onClick={() => setEditing('new')}><Plus /> Add product</Button> : undefined} />} />
      </Card>
      {editing && <ProductDialog product={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {dialog === 'import' && <ImportDialog onClose={() => setDialog(null)} />}
      {dialog === 'bulk' && <BulkPriceDialog ids={[...selected.keys()]} onClose={() => { setDialog(null); setSelected(new Map()) }} />}
      {dialog === 'labels' && <LabelsDialog products={[...selected.values()]} onClose={() => setDialog(null)} />}
    </>
  )
}
