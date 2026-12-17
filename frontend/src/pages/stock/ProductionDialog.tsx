import { useQuery } from '@tanstack/react-query'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field, Input } from '@/components/ui/input'
import { EmptyState, LoadingRows } from '@/components/ui/states'
import { apiAll, api } from '@/lib/api'
import { todayISO } from '@/lib/format'
import { useAction } from '@/lib/hooks'
import type { OutletRef, Product } from '@/lib/types'

/** Daily "quantity prepared" for prepared items that track stock. */
export function ProductionDialog({ outlet, onClose }: { outlet: OutletRef; onClose: () => void }) {
  const items = useQuery({
    queryKey: ['prepared-tracked'],
    queryFn: () => apiAll<Product>('products/', { product_type: 'prepared', track_stock: true, is_active: true }),
  })
  const [date, setDate] = React.useState(todayISO())
  const [qty, setQty] = React.useState<Record<number, string>>({})
  const entries = Object.entries(qty).filter(([, v]) => v && v !== '0')
  const save = useAction(
    () => api('stock/production/', { method: 'POST', body: { outlet: outlet.id, business_date: date, items: entries.map(([product, quantity]) => ({ product: Number(product), quantity })) } }),
    { success: 'Prepared quantities saved', invalidate: [['stock'], ['movements']], onSuccess: onClose },
  )
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Quantity prepared · ${outlet.name}`} description="Adds today's batch of prepared items to stock at their estimated cost."
        footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!entries.length} loading={save.isPending} onClick={() => save.mutate(undefined)}>Save</Button></>}>
        <Field label="Date" htmlFor="pd" className="mb-3 w-44"><Input id="pd" type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} /></Field>
        {items.isPending ? <LoadingRows rows={3} /> : !items.data?.length ? (
          <EmptyState title="No prepared items track stock" message="Open a prepared product and tick “Track stock with a daily quantity prepared entry”." />
        ) : (
          <ul className="divide-y divide-border">
            {items.data.map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-2">
                <label htmlFor={`pq-${p.id}`} className="flex-1 text-sm font-medium">{p.name}</label>
                <Input id={`pq-${p.id}`} className="num w-24 text-right" inputMode="numeric" placeholder="0" value={qty[p.id] ?? ''}
                  onChange={(e) => /^\d{0,6}$/.test(e.target.value) && setQty({ ...qty, [p.id]: e.target.value })} />
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
