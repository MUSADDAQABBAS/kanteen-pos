import { Plus } from 'lucide-react'
import * as React from 'react'
import { DataTable, type Col } from '@/components/DataTable'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Checkbox, Field, Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { fieldErrors, useAction } from '@/lib/hooks'
import { useCategories, useUnits } from '@/lib/queries'
import type { Category, Unit } from '@/lib/types'

export function CategoriesTab() {
  const q = useCategories()
  const [editing, setEditing] = React.useState<Category | 'new' | null>(null)
  const cols: Col<Category>[] = [
    { id: 'name', header: 'Name', cell: (c) => <span className="font-medium">{c.name}</span> },
    { id: 'sort', header: 'Order on sale screen', align: 'right', cell: (c) => c.sort_order },
    { id: 'st', header: 'Status', cell: (c) => (c.is_active ? <Badge tone="success">Active</Badge> : <Badge>Hidden</Badge>) },
  ]
  return (
    <>
      <div className="mb-3 flex justify-end"><Button onClick={() => setEditing('new')}><Plus /> Add category</Button></div>
      <Card className="max-w-3xl"><DataTable columns={cols} data={q.data} rowKey={(c) => c.id} loading={q.isPending} error={q.error} onRowClick={setEditing} /></Card>
      {editing && <CategoryDialog category={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function CategoryDialog({ category, onClose }: { category: Category | null; onClose: () => void }) {
  const [form, setForm] = React.useState({ name: category?.name ?? '', sort_order: category?.sort_order ?? 100, is_active: category?.is_active ?? true })
  const save = useAction((f: typeof form) => (category ? api(`categories/${category.id}/`, { method: 'PATCH', body: f }) : api('categories/', { method: 'POST', body: f })),
    { success: 'Category saved', invalidate: [['categories']], onSuccess: onClose })
  const errs = fieldErrors(save.error)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm" title={category ? 'Edit category' : 'Add category'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="cat-form" loading={save.isPending}>Save</Button></>}>
        <form id="cat-form" className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(form) }}>
          <Field label="Name" htmlFor="cn" error={errs.name}><Input id="cn" autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Order" htmlFor="co" hint="Lower numbers come first on the sale screen."><Input id="co" type="number" min={0} className="num" value={form.sort_order} onChange={(e) => setForm({ ...form, sort_order: Number(e.target.value) })} /></Field>
          <Checkbox label="Active" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function UnitsTab() {
  const q = useUnits()
  const [editing, setEditing] = React.useState<Unit | 'new' | null>(null)
  const cols: Col<Unit>[] = [
    { id: 'name', header: 'Name', cell: (u) => <span className="font-medium">{u.name}</span> },
    { id: 'sym', header: 'Symbol', cell: (u) => u.symbol },
    { id: 'dec', header: 'Fractions', cell: (u) => (u.allow_decimal ? 'Allowed (e.g. 0.5)' : 'Whole numbers') },
  ]
  return (
    <>
      <div className="mb-3 flex justify-end"><Button onClick={() => setEditing('new')}><Plus /> Add unit</Button></div>
      <Card className="max-w-3xl"><DataTable columns={cols} data={q.data} rowKey={(u) => u.id} loading={q.isPending} error={q.error} onRowClick={setEditing} /></Card>
      {editing && <UnitDialog unit={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function UnitDialog({ unit, onClose }: { unit: Unit | null; onClose: () => void }) {
  const [form, setForm] = React.useState({ name: unit?.name ?? '', symbol: unit?.symbol ?? '', allow_decimal: unit?.allow_decimal ?? false })
  const save = useAction((f: typeof form) => (unit ? api(`units/${unit.id}/`, { method: 'PATCH', body: f }) : api('units/', { method: 'POST', body: f })),
    { success: 'Unit saved', invalidate: [['units']], onSuccess: onClose })
  const errs = fieldErrors(save.error)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm" title={unit ? 'Edit unit' : 'Add unit'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="unit-form" loading={save.isPending}>Save</Button></>}>
        <form id="unit-form" className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(form) }}>
          <Field label="Name" htmlFor="un" error={errs.name}><Input id="un" autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Symbol" htmlFor="us" error={errs.symbol}><Input id="us" value={form.symbol} onChange={(e) => setForm({ ...form, symbol: e.target.value })} /></Field>
          <Checkbox label="Allow fractions (kg, litre)" checked={form.allow_decimal} onChange={(e) => setForm({ ...form, allow_decimal: e.target.checked })} />
        </form>
      </DialogContent>
    </Dialog>
  )
}
