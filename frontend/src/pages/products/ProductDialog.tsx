import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Barcode, ImagePlus, Plus, Trash2, X } from 'lucide-react'
import * as React from 'react'
import { useMe } from '@/auth/AuthProvider'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Checkbox, Field, Input, Select } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/misc'
import { Alert, EmptyState, LoadingRows } from '@/components/ui/states'
import { api } from '@/lib/api'
import { fmtDateTime, fmtMoney, fmtPct } from '@/lib/format'
import { fieldErrors, useAction } from '@/lib/hooks'
import { D, isDecimalInput } from '@/lib/money'
import { useCategories, useUnits } from '@/lib/queries'
import type { PriceChange, Product, ProductType } from '@/lib/types'

interface Form {
  name: string
  sku: string
  product_type: ProductType
  category: number | ''
  unit: number | ''
  sale_price: string
  cost_price: string
  track_stock: boolean
  reorder_level: string
  is_active: boolean
  barcodes: string[]
  outlet_prices: { outlet: number; sale_price: string }[]
}

const TYPE_HELP: Record<ProductType, string> = {
  packaged: 'Bought ready to sell, usually with a barcode. Stock is tracked at weighted average cost.',
  prepared: 'Made at the outlet (samosa, chai). Sold from tap buttons; cost is your estimate per item.',
  ingredient: 'Bought and counted (flour, oil, milk) but never sold.',
}

export function ProductDialog({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const me = useMe()
  const qc = useQueryClient()
  const categories = useCategories()
  const units = useUnits()
  const [form, setForm] = React.useState<Form>(() => ({
    name: product?.name ?? '', sku: product?.sku ?? '', product_type: product?.product_type ?? 'packaged',
    category: product?.category ?? '', unit: product?.unit ?? '', sale_price: product?.sale_price ?? '',
    cost_price: product?.cost_price ? D(product.cost_price).toString() : '', track_stock: product?.track_stock ?? true,
    reorder_level: product ? D(product.reorder_level).toString() : '0', is_active: product?.is_active ?? true,
    barcodes: product?.barcodes ?? [], outlet_prices: product?.outlet_prices ?? [],
  }))
  React.useEffect(() => {
    if (form.unit === '' && units.data?.length) setForm((f) => ({ ...f, unit: units.data.find((u) => u.symbol === 'pcs')?.id ?? units.data[0]!.id }))
  }, [units.data, form.unit])
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }))
  const [newCode, setNewCode] = React.useState('')
  const seeCost = me.permissions.see_cost
  const unit = units.data?.find((u) => u.id === form.unit)

  const save = useAction(
    (f: Form) => {
      const body: Record<string, unknown> = {
        ...f, sku: f.sku.trim() || null, category: f.category || null, sale_price: f.product_type === 'ingredient' ? '0' : f.sale_price,
        cost_price: f.cost_price || '0', reorder_level: f.reorder_level || '0',
        track_stock: f.product_type === 'prepared' ? f.track_stock : true,
      }
      if (!seeCost) delete body.cost_price
      return product ? api<Product>(`products/${product.id}/`, { method: 'PATCH', body }) : api<Product>('products/', { method: 'POST', body })
    },
    { success: product ? 'Product saved' : 'Product added', invalidate: [['products'], ['pos-catalogue']], onSuccess: onClose },
  )
  const errs = fieldErrors(save.error)

  const addCode = () => {
    const code = newCode.trim()
    if (code && !form.barcodes.includes(code)) set('barcodes', [...form.barcodes, code])
    setNewCode('')
  }
  const gen = useAction(() => api<{ code: string }>(`products/${product!.id}/generate_barcode/`, { method: 'POST' }), {
    success: (r) => `Barcode ${r.code} created`,
    onSuccess: (r) => set('barcodes', [...form.barcodes.filter((c) => c !== r.code), r.code]),
  })
  const fileRef = React.useRef<HTMLInputElement>(null)
  const image = useAction((file: File | null) => {
    const fd = new FormData()
    if (file) fd.append('image', file)
    return api<Product>(`products/${product!.id}/image/`, { method: 'POST', body: fd })
  }, { success: 'Picture updated', invalidate: [['products']], onSuccess: (p) => qc.setQueryData(['product', p.id], p) })
  const [img, setImg] = React.useState(product?.image ?? null)

  const outletPrice = (id: number) => form.outlet_prices.find((o) => o.outlet === id)?.sale_price ?? ''
  const setOutletPrice = (id: number, v: string) =>
    set('outlet_prices', v === '' ? form.outlet_prices.filter((o) => o.outlet !== id) : [...form.outlet_prices.filter((o) => o.outlet !== id), { outlet: id, sale_price: v }])

  const margin = seeCost && form.product_type !== 'ingredient' && D(form.sale_price).gt(0) && D(form.cost_price).gt(0)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="xl" title={product ? product.name : 'Add product'}
        footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="product-form" loading={save.isPending}>Save product</Button></>}>
        <Tabs defaultValue="details">
          <TabsList className="mb-4">
            <TabsTrigger value="details">Details</TabsTrigger>
            <TabsTrigger value="prices">Outlet prices</TabsTrigger>
            {product && <TabsTrigger value="history">Price history</TabsTrigger>}
          </TabsList>
          <form id="product-form" onSubmit={(e) => { e.preventDefault(); save.mutate(form) }}>
            <TabsContent value="details" forceMount className="data-[state=inactive]:hidden">
              {save.error && !Object.keys(errs).length && <Alert tone="danger" className="mb-3">{(save.error as Error).message}</Alert>}
              <div className="grid gap-4 lg:grid-cols-[1fr_220px]">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Name" htmlFor="pn" error={errs.name} className="sm:col-span-2" required>
                    <Input id="pn" value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus={!product} />
                  </Field>
                  <Field label="Type" htmlFor="pt" hint={TYPE_HELP[form.product_type]} className="sm:col-span-2">
                    <Select id="pt" value={form.product_type} onChange={(e) => set('product_type', e.target.value as ProductType)}>
                      <option value="packaged">Packaged</option>
                      <option value="prepared">Prepared</option>
                      <option value="ingredient">Ingredient</option>
                    </Select>
                  </Field>
                  <Field label="Category" htmlFor="pc" error={errs.category}>
                    <Select id="pc" value={form.category} onChange={(e) => set('category', e.target.value ? Number(e.target.value) : '')}>
                      <option value="">No category</option>
                      {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </Select>
                  </Field>
                  <Field label="Unit" htmlFor="pu" error={errs.unit}>
                    <Select id="pu" value={form.unit} onChange={(e) => set('unit', Number(e.target.value))}>
                      {units.data?.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.symbol})</option>)}
                    </Select>
                  </Field>
                  {form.product_type !== 'ingredient' && (
                    <Field label="Selling price (Rs)" htmlFor="ps" error={errs.sale_price} required>
                      <Input id="ps" inputMode="decimal" className="num" value={form.sale_price} onChange={(e) => isDecimalInput(e.target.value) && set('sale_price', e.target.value)} />
                    </Field>
                  )}
                  {seeCost && (
                    <Field label={form.product_type === 'prepared' ? 'Estimated cost per item (Rs)' : 'Last purchase cost (Rs)'} htmlFor="pcost" error={errs.cost_price}
                      hint={form.product_type === 'prepared' ? 'Used as cost of goods sold.' : 'Updated by purchases. Stock uses the average cost per outlet.'}>
                      <Input id="pcost" inputMode="decimal" className="num" value={form.cost_price} onChange={(e) => isDecimalInput(e.target.value, 4) && set('cost_price', e.target.value)} />
                    </Field>
                  )}
                  <Field label="SKU / item code" htmlFor="psku" error={errs.sku}>
                    <Input id="psku" value={form.sku} onChange={(e) => set('sku', e.target.value)} />
                  </Field>
                  <Field label="Reorder level" htmlFor="pr" hint="Low-stock alert at or below this." error={errs.reorder_level}>
                    <Input id="pr" inputMode="decimal" className="num" value={form.reorder_level} onChange={(e) => isDecimalInput(e.target.value, unit?.allow_decimal ? 3 : 0) && set('reorder_level', e.target.value)} />
                  </Field>
                  {margin && (
                    <p className="text-[13px] text-muted-foreground sm:col-span-2">
                      Margin per item: <span className="num font-medium text-foreground">{fmtMoney(D(form.sale_price).minus(D(form.cost_price)))}</span>
                      {' '}(<span className="num">{fmtPct(D(form.sale_price).minus(D(form.cost_price)).div(D(form.sale_price)).times(100))}</span> of the price)
                    </p>
                  )}
                  <div className="flex flex-wrap gap-x-6 gap-y-2 sm:col-span-2">
                    {form.product_type === 'prepared' && (
                      <Checkbox label="Track stock with a daily “quantity prepared” entry" checked={form.track_stock} onChange={(e) => set('track_stock', e.target.checked)} />
                    )}
                    <Checkbox label="Active (shown for sale)" checked={form.is_active} onChange={(e) => set('is_active', e.target.checked)} />
                  </div>
                </div>

                <div className="grid content-start gap-4">
                  <div>
                    <p className="mb-1.5 text-[13px] font-medium">Picture</p>
                    <div className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-md border border-border bg-surface-2">
                      {img ? <img src={img} alt="" className="size-full object-cover" /> : <ImagePlus className="size-8 text-muted-foreground" aria-hidden />}
                    </div>
                    {product ? (
                      <div className="mt-2 flex gap-2">
                        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => {
                          const f = e.target.files?.[0]
                          if (f) image.mutate(f, { onSuccess: (p) => setImg(p.image) })
                          e.target.value = ''
                        }} />
                        <Button size="sm" variant="secondary" onClick={() => fileRef.current?.click()} loading={image.isPending}>Upload</Button>
                        {img && <Button size="sm" variant="ghost" onClick={() => image.mutate(null, { onSuccess: () => setImg(null) })}>Remove</Button>}
                      </div>
                    ) : <p className="mt-1 text-[12px] text-muted-foreground">Save the product first, then add a picture.</p>}
                  </div>
                  <div>
                    <p className="mb-1.5 text-[13px] font-medium">Barcodes</p>
                    <ul className="mb-2 space-y-1">
                      {form.barcodes.map((code) => (
                        <li key={code} className="flex items-center justify-between rounded border border-border px-2 py-1 font-mono text-[13px]">
                          {code}
                          <button type="button" className="rounded p-0.5 text-muted-foreground hover:bg-muted" aria-label={`Remove barcode ${code}`} onClick={() => set('barcodes', form.barcodes.filter((c) => c !== code))}><X className="size-3.5" /></button>
                        </li>
                      ))}
                      {form.barcodes.length === 0 && <li className="text-[12px] text-muted-foreground">None yet.</li>}
                    </ul>
                    <div className="flex gap-1.5">
                      <Input data-scan="native" aria-label="New barcode" placeholder="Scan or type" value={newCode} className="font-mono"
                        onChange={(e) => setNewCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCode() } }} />
                      <Button size="icon" variant="secondary" onClick={addCode} aria-label="Add barcode"><Plus /></Button>
                    </div>
                    {errs.barcodes && <p className="mt-1 text-[12px] text-destructive">{errs.barcodes}</p>}
                    {product && (
                      <Button size="sm" variant="ghost" className="mt-1.5 px-1" onClick={() => gen.mutate(undefined)} loading={gen.isPending}>
                        <Barcode /> Create an internal barcode
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            </TabsContent>
            <TabsContent value="prices">
              <p className="mb-3 text-sm text-muted-foreground">Leave empty to use the main selling price{form.sale_price ? ` (${fmtMoney(form.sale_price)})` : ''}.</p>
              <div className="grid max-w-md gap-2">
                {me.outlets.map((o) => (
                  <div key={o.id} className="flex items-center gap-3">
                    <label htmlFor={`op-${o.id}`} className="flex-1 text-sm">{o.name}</label>
                    <Input id={`op-${o.id}`} className="num w-32 text-right" inputMode="decimal" placeholder={form.sale_price} value={outletPrice(o.id)}
                      onChange={(e) => isDecimalInput(e.target.value) && setOutletPrice(o.id, e.target.value)} />
                    {outletPrice(o.id) && <Button size="icon-sm" variant="ghost" aria-label="Use main price" onClick={() => setOutletPrice(o.id, '')}><Trash2 /></Button>}
                  </div>
                ))}
              </div>
            </TabsContent>
          </form>
          {product && <TabsContent value="history"><PriceHistory productId={product.id} seeCost={seeCost} /></TabsContent>}
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}

function PriceHistory({ productId, seeCost }: { productId: number; seeCost: boolean }) {
  const q = useQuery({ queryKey: ['price-history', productId], queryFn: () => api<PriceChange[]>(`products/${productId}/price_history/`) })
  if (q.isPending) return <LoadingRows rows={4} />
  if (!q.data?.length) return <EmptyState title="No price changes yet" />
  return (
    <table className="w-full text-sm">
      <thead><tr className="border-b border-border text-left text-[12px] uppercase text-muted-foreground">
        <th className="py-2">When</th><th>By</th><th>Outlet</th><th className="text-right">Price</th>{seeCost && <th className="text-right">Cost</th>}<th>Note</th>
      </tr></thead>
      <tbody>
        {q.data.map((h) => (
          <tr key={h.id} className="border-b border-border last:border-0">
            <td className="num py-2 whitespace-nowrap">{fmtDateTime(h.changed_at)}</td>
            <td>{h.changed_by_name ?? '—'}</td>
            <td>{h.outlet_name ?? <Badge>All</Badge>}</td>
            <td className="num text-right">{h.old_sale_price ? `${fmtMoney(h.old_sale_price, { symbol: false })} → ` : ''}{fmtMoney(h.new_sale_price, { symbol: false })}</td>
            {seeCost && <td className="num text-right">{h.new_cost_price !== h.old_cost_price && h.new_cost_price ? `${h.old_cost_price ? fmtMoney(h.old_cost_price, { symbol: false }) + ' → ' : ''}${fmtMoney(h.new_cost_price, { symbol: false })}` : '—'}</td>}
            <td className="text-muted-foreground">{h.note}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
