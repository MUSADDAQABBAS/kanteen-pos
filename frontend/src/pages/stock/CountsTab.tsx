import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ClipboardCheck, Plus } from 'lucide-react'
import * as React from 'react'
import { DataTable, type Col } from '@/components/DataTable'
import { ProductSearch } from '@/components/ProductSearch'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Alert, EmptyState, LoadingRows } from '@/components/ui/states'
import { api, type Page } from '@/lib/api'
import { fmtDateTime, fmtQty } from '@/lib/format'
import { useAction } from '@/lib/hooks'
import { D } from '@/lib/money'
import type { OutletRef, Product } from '@/lib/types'
import { cn } from '@/lib/utils'

interface Count { id: number; outlet_name: string; status: 'open' | 'posted' | 'cancelled'; note: string; created_by_name: string; created_at: string; posted_by_name: string | null; posted_at: string | null; line_count: number }
interface Line { id: number; product: number; product_name: string; unit_symbol: string; counted_quantity: string; expected_quantity: string | null; difference: string | null }

export function CountsTab({ outlet }: { outlet: OutletRef }) {
  const [open, setOpen] = React.useState<number | null>(null)
  const list = useQuery({ queryKey: ['counts', outlet.id], queryFn: () => api<Page<Count>>('stock/counts/', { query: { outlet: outlet.id } }) })
  const start = useAction(() => api<Count>('stock/counts/', { method: 'POST', body: { outlet: outlet.id } }), { invalidate: [['counts']], onSuccess: (c) => setOpen(c.id) })
  const cols: Col<Count>[] = [
    { id: 'w', header: 'Started', cell: (c) => <span className="num">{fmtDateTime(c.created_at)}</span> },
    { id: 'b', header: 'By', cell: (c) => c.created_by_name },
    { id: 'n', header: 'Items', align: 'right', cell: (c) => c.line_count },
    { id: 's', header: 'Status', cell: (c) => <Badge tone={c.status === 'open' ? 'warning' : c.status === 'posted' ? 'success' : 'neutral'}>{{ open: 'In progress', posted: 'Posted', cancelled: 'Cancelled' }[c.status]}</Badge> },
    { id: 'p', header: 'Posted', hideBelow: 'md', cell: (c) => (c.posted_at ? `${fmtDateTime(c.posted_at)} · ${c.posted_by_name}` : '—') },
  ]
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Count what is on the shelf. The system quantity is hidden until you post, so the count is not influenced.</p>
        <Button onClick={() => start.mutate(undefined)} loading={start.isPending}><Plus /> Start a count</Button>
      </div>
      <Card>
        <DataTable columns={cols} data={list.data?.results} rowKey={(c) => c.id} loading={list.isPending} error={list.error} onRowClick={(c) => setOpen(c.id)}
          empty={<EmptyState icon={<ClipboardCheck />} title="No stock counts yet" />} />
      </Card>
      {open && <CountDialog id={open} onClose={() => setOpen(null)} />}
    </>
  )
}

function CountDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const qc = useQueryClient()
  const count = useQuery({ queryKey: ['count', id], queryFn: () => api<Count>(`stock/counts/${id}/`) })
  const lines = useQuery({ queryKey: ['count-lines', id], queryFn: () => api<Line[]>(`stock/counts/${id}/lines/`) })
  const [edits, setEdits] = React.useState<Record<number, { name: string; unit: string; qty: string }>>({})
  const [confirming, setConfirming] = React.useState(false)
  const status = count.data?.status
  const add = (p: Product) => setEdits((e) => ({ ...e, [p.id]: e[p.id] ?? { name: p.name, unit: p.unit_symbol, qty: '' } }))
  React.useEffect(() => {
    if (lines.data) setEdits((e) => ({ ...Object.fromEntries(lines.data.map((l) => [l.product, { name: l.product_name, unit: l.unit_symbol, qty: D(l.counted_quantity).toString() }])), ...e }))
  }, [lines.data])
  const entries = Object.entries(edits).filter(([, v]) => v.qty !== '')
  const save = useAction(() => api<Line[]>(`stock/counts/${id}/lines/`, { method: 'PUT', body: { lines: entries.map(([product, v]) => ({ product: Number(product), quantity: v.qty })) } }),
    { success: 'Count saved', onSuccess: (l) => qc.setQueryData(['count-lines', id], l) })
  const post = useAction(async () => {
    if (entries.length) await api(`stock/counts/${id}/lines/`, { method: 'PUT', body: { lines: entries.map(([product, v]) => ({ product: Number(product), quantity: v.qty })) } })
    return api(`stock/counts/${id}/post/`, { method: 'POST' })
  }, { success: 'Count posted: stock corrected', invalidate: [['counts'], ['count', id], ['count-lines', id], ['stock'], ['movements']], onSuccess: () => setConfirming(false) })
  const cancel = useAction(() => api(`stock/counts/${id}/cancel/`, { method: 'POST' }), { success: 'Count cancelled', invalidate: [['counts']], onSuccess: onClose })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="xl" title={`Stock count #${id}`} description={count.data ? `${count.data.outlet_name} · started ${fmtDateTime(count.data.created_at)} by ${count.data.created_by_name}` : undefined}
        footer={status === 'open' ? <>
          <Button variant="ghost" onClick={() => cancel.mutate(undefined)}>Cancel count</Button>
          <Button variant="secondary" disabled={!entries.length} loading={save.isPending} onClick={() => save.mutate(undefined)}>Save progress</Button>
          <Button disabled={!entries.length} onClick={() => setConfirming(true)}>Post count</Button>
        </> : undefined}>
        {lines.isPending ? <LoadingRows /> : status === 'open' ? (
          <div className="grid gap-3">
            <ProductSearch onPick={add} types={['packaged', 'ingredient', 'prepared']} placeholder="Scan or search each item you count" autoFocus />
            {confirming && (
              <Alert tone="warning" title="Post this count?">
                <p>Stock will be set to the counted quantities for {entries.length} item(s). Differences are recorded as count adjustments (ingredients as usage).</p>
                <div className="mt-2 flex gap-2"><Button size="sm" loading={post.isPending} onClick={() => post.mutate(undefined)}>Yes, post</Button><Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>Not yet</Button></div>
              </Alert>
            )}
            {Object.keys(edits).length === 0 ? <EmptyState title="Nothing counted yet" message="Scan an item or search for it, then type how many you counted." /> : (
              <ul className="divide-y divide-border rounded-md border border-border">
                {Object.entries(edits).map(([pid, v]) => (
                  <li key={pid} className="flex items-center gap-3 px-3 py-2">
                    <span className="flex-1 text-sm font-medium">{v.name}</span>
                    <Input aria-label={`Counted ${v.name}`} className="num w-28 text-right" inputMode="decimal" placeholder="Count" value={v.qty}
                      onChange={(e) => /^\d{0,7}(\.\d{0,3})?$/.test(e.target.value) && setEdits({ ...edits, [pid]: { ...v, qty: e.target.value } })} />
                    <span className="w-8 text-[13px] text-muted-foreground">{v.unit}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead><tr className="border-b border-border text-left text-[12px] uppercase text-muted-foreground"><th className="py-2">Item</th><th className="text-right">System</th><th className="text-right">Counted</th><th className="text-right">Difference</th></tr></thead>
            <tbody>{lines.data?.map((l) => (
              <tr key={l.id} className="border-b border-border"><td className="py-1.5">{l.product_name}</td><td className="num text-right">{fmtQty(l.expected_quantity)}</td><td className="num text-right">{fmtQty(l.counted_quantity)}</td>
                <td className={cn('num text-right font-medium', l.difference && D(l.difference).isNegative() && 'text-destructive')}>{l.difference && D(l.difference).gt(0) ? '+' : ''}{fmtQty(l.difference)}</td></tr>
            ))}</tbody>
          </table>
        )}
      </DialogContent>
    </Dialog>
  )
}
