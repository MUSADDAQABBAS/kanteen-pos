import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import * as React from 'react'
import { DataTable, type Col } from '@/components/DataTable'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Checkbox, Field, Input } from '@/components/ui/input'
import { EmptyState } from '@/components/ui/states'
import { api } from '@/lib/api'
import { fieldErrors, useAction } from '@/lib/hooks'
import type { Outlet } from '@/lib/types'

const empty = { code: '', name: '', address: '', phone: '', is_active: true }

export function OutletsTab() {
  const q = useQuery({ queryKey: ['outlets'], queryFn: () => api<Outlet[]>('outlets/') })
  const [editing, setEditing] = React.useState<Outlet | 'new' | null>(null)
  const cols: Col<Outlet>[] = [
    { id: 'code', header: 'Code', cell: (o) => <span className="font-mono text-[13px]">{o.code}</span> },
    { id: 'name', header: 'Name', cell: (o) => <span className="font-medium">{o.name}</span> },
    { id: 'address', header: 'Address', cell: (o) => o.address || '—', hideBelow: 'md' },
    { id: 'phone', header: 'Phone', cell: (o) => o.phone || '—', hideBelow: 'md' },
    { id: 'status', header: 'Status', cell: (o) => (o.is_active ? <Badge tone="success">Active</Badge> : <Badge>Inactive</Badge>) },
  ]
  return (
    <>
      <div className="mb-3 flex justify-end">
        <Button onClick={() => setEditing('new')}><Plus /> Add outlet</Button>
      </div>
      <Card>
        <DataTable
          columns={cols}
          data={q.data}
          rowKey={(o) => o.id}
          loading={q.isPending}
          error={q.error}
          onRetry={() => q.refetch()}
          onRowClick={(o) => setEditing(o)}
          empty={<EmptyState title="No outlets yet" message="Add the first outlet to start selling." />}
        />
      </Card>
      {editing && <OutletDialog outlet={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function OutletDialog({ outlet, onClose }: { outlet: Outlet | null; onClose: () => void }) {
  const [form, setForm] = React.useState(outlet ? { code: outlet.code, name: outlet.name, address: outlet.address, phone: outlet.phone, is_active: outlet.is_active } : empty)
  const save = useAction(
    (f: typeof empty) => (outlet ? api(`outlets/${outlet.id}/`, { method: 'PATCH', body: f }) : api('outlets/', { method: 'POST', body: f })),
    { success: outlet ? 'Outlet updated' : 'Outlet added', invalidate: [['outlets'], ['me']], onSuccess: onClose },
  )
  const errs = fieldErrors(save.error)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={outlet ? `Edit ${outlet.name}` : 'Add outlet'}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" form="outlet-form" loading={save.isPending}>Save</Button>
          </>
        }
      >
        <form id="outlet-form" className="grid gap-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); save.mutate(form) }}>
          <Field label="Code" htmlFor="oc" hint="Short, e.g. MAIN" error={errs.code} required>
            <Input id="oc" value={form.code} maxLength={8} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} autoFocus />
          </Field>
          <Field label="Name" htmlFor="on" error={errs.name} className="sm:col-span-2" required>
            <Input id="on" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Address" htmlFor="oa" className="sm:col-span-2"><Input id="oa" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
          <Field label="Phone" htmlFor="op"><Input id="op" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
          <Checkbox label="Active" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
        </form>
      </DialogContent>
    </Dialog>
  )
}
