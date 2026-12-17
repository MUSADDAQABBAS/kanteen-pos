import { useQuery } from '@tanstack/react-query'
import { ArrowRightLeft, Plus, Trash2 } from 'lucide-react'
import * as React from 'react'
import { useMe } from '@/auth/AuthProvider'
import { DataTable, type Col } from '@/components/DataTable'
import { ProductSearch } from '@/components/ProductSearch'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field, Input, Select } from '@/components/ui/input'
import { Alert, EmptyState } from '@/components/ui/states'
import { api, type Page } from '@/lib/api'
import { fmtDateTime, fmtQty } from '@/lib/format'
import { useAction } from '@/lib/hooks'
import { D } from '@/lib/money'
import type { OutletRef, Product } from '@/lib/types'

interface Transfer { id: number; from_outlet_name: string; to_outlet_name: string; note: string; created_by_name: string; created_at: string; lines: { product_name: string; quantity: string }[] }

export function TransfersTab({ outlet }: { outlet: OutletRef }) {
  const me = useMe()
  const [creating, setCreating] = React.useState(false)
  const list = useQuery({ queryKey: ['transfers'], queryFn: () => api<Page<Transfer>>('stock/transfers/') })
  const cols: Col<Transfer>[] = [
    { id: 'w', header: 'When', cell: (t) => <span className="num">{fmtDateTime(t.created_at)}</span> },
    { id: 'r', header: 'Route', cell: (t) => `${t.from_outlet_name} → ${t.to_outlet_name}` },
    { id: 'i', header: 'Items', cell: (t) => <span className="line-clamp-1">{t.lines.map((l) => `${l.product_name} × ${fmtQty(l.quantity)}`).join(', ')}</span> },
    { id: 'b', header: 'By', hideBelow: 'md', cell: (t) => t.created_by_name },
  ]
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Stock leaves one outlet and arrives at the other at once, valued at the sending outlet's average cost.</p>
        <Button onClick={() => setCreating(true)} disabled={me.outlets.length < 2}><Plus /> New transfer</Button>
      </div>
      {me.outlets.length < 2 && <Alert className="mb-3">You need access to two outlets to move stock between them.</Alert>}
      <Card><DataTable columns={cols} data={list.data?.results} rowKey={(t) => t.id} loading={list.isPending} error={list.error} empty={<EmptyState icon={<ArrowRightLeft />} title="No transfers yet" />} /></Card>
      {creating && <TransferDialog from={outlet} onClose={() => setCreating(false)} />}
    </>
  )
}

function TransferDialog({ from, onClose }: { from: OutletRef; onClose: () => void }) {
  const me = useMe()
  const [src, setSrc] = React.useState(from.id)
  const [dst, setDst] = React.useState(me.outlets.find((o) => o.id !== from.id)?.id ?? 0)
  const [note, setNote] = React.useState('')
  const [lines, setLines] = React.useState<{ product: Product; qty: string }[]>([])
  const save = useAction(() => api('stock/transfers/', { method: 'POST', body: { from_outlet: src, to_outlet: dst, note, lines: lines.map((l) => ({ product: l.product.id, quantity: l.qty })) } }),
    { success: 'Stock transferred', invalidate: [['transfers'], ['stock'], ['movements']], onSuccess: onClose })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg" title="Move stock between outlets"
        footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!lines.length || src === dst || lines.some((l) => !D(l.qty).gt(0))} loading={save.isPending} onClick={() => save.mutate(undefined)}>Transfer</Button></>}>
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="From" htmlFor="tr-f"><Select id="tr-f" value={src} onChange={(e) => setSrc(Number(e.target.value))}>{me.outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field>
            <Field label="To" htmlFor="tr-t" error={src === dst ? 'Choose a different outlet.' : undefined}><Select id="tr-t" value={dst} onChange={(e) => setDst(Number(e.target.value))}>{me.outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field>
          </div>
          <ProductSearch onPick={(p) => !lines.some((l) => l.product.id === p.id) && setLines([...lines, { product: p, qty: '1' }])} types={['packaged', 'ingredient', 'prepared']} />
          {lines.map((l, i) => (
            <div key={l.product.id} className="flex items-center gap-2">
              <span className="flex-1 text-sm font-medium">{l.product.name}</span>
              <Input aria-label={`Quantity of ${l.product.name}`} className="num w-24 text-right" inputMode="decimal" value={l.qty} onChange={(e) => /^\d{0,6}(\.\d{0,3})?$/.test(e.target.value) && setLines(lines.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
              <span className="w-8 text-[13px] text-muted-foreground">{l.product.unit_symbol}</span>
              <Button size="icon-sm" variant="ghost" aria-label="Remove" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 /></Button>
            </div>
          ))}
          <Field label="Note" htmlFor="tr-n"><Input id="tr-n" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Science Block ran out of water" /></Field>
        </div>
      </DialogContent>
    </Dialog>
  )
}
