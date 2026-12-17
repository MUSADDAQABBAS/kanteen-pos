import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import * as React from 'react'
import { DataTable, type Col } from '@/components/DataTable'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Checkbox, Field, Input, Select } from '@/components/ui/input'
import { EmptyState } from '@/components/ui/states'
import { api } from '@/lib/api'
import { fieldErrors, useAction } from '@/lib/hooks'
import type { Outlet, Terminal } from '@/lib/types'

export function TerminalsTab() {
  const q = useQuery({ queryKey: ['terminals'], queryFn: () => api<Terminal[]>('terminals/') })
  const outlets = useQuery({ queryKey: ['outlets'], queryFn: () => api<Outlet[]>('outlets/') })
  const [editing, setEditing] = React.useState<Terminal | 'new' | null>(null)
  const cols: Col<Terminal>[] = [
    { id: 'code', header: 'Code', cell: (t) => <span className="font-mono text-[13px] font-semibold">{t.code}</span> },
    { id: 'name', header: 'Name', cell: (t) => t.name },
    { id: 'outlet', header: 'Outlet', cell: (t) => t.outlet_name },
    { id: 'status', header: 'Status', cell: (t) => (t.is_active ? <Badge tone="success">Active</Badge> : <Badge>Inactive</Badge>) },
  ]
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Each counter has a short code. It starts every receipt number, so receipts stay unique even offline.</p>
        <Button onClick={() => setEditing('new')} disabled={!outlets.data?.length}><Plus /> Add terminal</Button>
      </div>
      <Card>
        <DataTable columns={cols} data={q.data} rowKey={(t) => t.id} loading={q.isPending} error={q.error} onRetry={() => q.refetch()} onRowClick={setEditing}
          empty={<EmptyState title="No terminals yet" message={outlets.data?.length ? 'Add one terminal for each counter.' : 'Add an outlet first.'} />} />
      </Card>
      {editing && outlets.data && <TerminalDialog terminal={editing === 'new' ? null : editing} outlets={outlets.data} onClose={() => setEditing(null)} />}
    </>
  )
}

function TerminalDialog({ terminal, outlets, onClose }: { terminal: Terminal | null; outlets: Outlet[]; onClose: () => void }) {
  const [form, setForm] = React.useState({
    code: terminal?.code ?? '', name: terminal?.name ?? '', outlet: terminal?.outlet ?? outlets[0]?.id ?? 0, is_active: terminal?.is_active ?? true,
  })
  const save = useAction(
    (f: typeof form) => (terminal ? api(`terminals/${terminal.id}/`, { method: 'PATCH', body: f }) : api('terminals/', { method: 'POST', body: f })),
    { success: terminal ? 'Terminal updated' : 'Terminal added', invalidate: [['terminals']], onSuccess: onClose },
  )
  const errs = fieldErrors(save.error)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={terminal ? `Edit terminal ${terminal.code}` : 'Add terminal'}
        footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="terminal-form" loading={save.isPending}>Save</Button></>}>
        <form id="terminal-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(form) }}>
          <Field label="Code" htmlFor="tc" hint="1–6 letters or digits, e.g. M1" error={errs.code} required>
            <Input id="tc" value={form.code} maxLength={6} autoFocus disabled={!!terminal} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} />
          </Field>
          <Field label="Name" htmlFor="tn" error={errs.name} required>
            <Input id="tn" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Outlet" htmlFor="to" error={errs.outlet} className="sm:col-span-2">
            <Select id="to" value={form.outlet} disabled={!!terminal} onChange={(e) => setForm({ ...form, outlet: Number(e.target.value) })}>
              {outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </Select>
          </Field>
          {terminal && <p className="text-[12px] text-muted-foreground sm:col-span-2">Code and outlet cannot change once a terminal exists, because receipts already use them.</p>}
          <Checkbox label="Active" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
        </form>
      </DialogContent>
    </Dialog>
  )
}
