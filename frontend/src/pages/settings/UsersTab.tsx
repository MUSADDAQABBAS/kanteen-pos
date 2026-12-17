import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import * as React from 'react'
import { useMe } from '@/auth/AuthProvider'
import { DataTable, type Col } from '@/components/DataTable'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Checkbox, Field, Input, Select } from '@/components/ui/input'
import { api, type Page } from '@/lib/api'
import { fmtDateTime, titleCase } from '@/lib/format'
import { fieldErrors, useAction } from '@/lib/hooks'
import type { Outlet, Role, User } from '@/lib/types'
import { AccountRequests } from './AccountRequests'

export function UsersTab() {
  const [page, setPage] = React.useState(1)
  const q = useQuery({ queryKey: ['users', page], queryFn: () => api<Page<User>>('users/', { query: { page } }) })
  const outlets = useQuery({ queryKey: ['outlets'], queryFn: () => api<Outlet[]>('outlets/') })
  const [editing, setEditing] = React.useState<User | 'new' | null>(null)
  const outletName = (id: number) => outlets.data?.find((o) => o.id === id)?.name ?? `#${id}`
  const cols: Col<User>[] = [
    { id: 'name', header: 'Name', cell: (u) => <div><p className="font-medium">{u.name}</p><p className="text-[12px] text-muted-foreground">{u.username}</p></div> },
    { id: 'role', header: 'Role', cell: (u) => <Badge tone={u.role === 'owner' ? 'success' : 'outline'}>{titleCase(u.role)}</Badge> },
    { id: 'outlets', header: 'Outlets', cell: (u) => (u.role === 'owner' ? 'All outlets' : u.outlets.map(outletName).join(', ') || '—'), hideBelow: 'md' },
    { id: 'pin', header: 'Approval PIN', cell: (u) => (u.role === 'cashier' ? '—' : u.has_pin ? 'Set' : <Badge tone="warning">Not set</Badge>), hideBelow: 'sm' },
    { id: 'last', header: 'Last sign-in', cell: (u) => fmtDateTime(u.last_login), hideBelow: 'lg' },
    { id: 'status', header: 'Status', cell: (u) => (u.is_active ? <Badge tone="success">Active</Badge> : <Badge>Disabled</Badge>) },
  ]
  return (
    <>
      {outlets.data && <AccountRequests outlets={outlets.data} />}
      <div className="mb-3 flex justify-end">
        <Button onClick={() => setEditing('new')} disabled={!outlets.data}><Plus /> Add user</Button>
      </div>
      <Card>
        <DataTable columns={cols} data={q.data?.results} rowKey={(u) => u.id} loading={q.isPending} error={q.error} onRetry={() => q.refetch()}
          onRowClick={setEditing} page={page} total={q.data?.count} onPageChange={setPage} />
      </Card>
      {editing && outlets.data && <UserDialog user={editing === 'new' ? null : editing} outlets={outlets.data} onClose={() => setEditing(null)} />}
    </>
  )
}

function UserDialog({ user, outlets, onClose }: { user: User | null; outlets: Outlet[]; onClose: () => void }) {
  const me = useMe()
  const [form, setForm] = React.useState({
    username: user?.username ?? '', display_name: user?.display_name ?? '', role: (user?.role ?? 'cashier') as Role,
    outlets: user?.outlets ?? [], is_active: user?.is_active ?? true, password: '', pin: '',
  })
  const save = useAction(
    (f: typeof form) => {
      const body: Record<string, unknown> = { ...f }
      if (!f.password) delete body.password
      if (!f.pin) delete body.pin
      return user ? api(`users/${user.id}/`, { method: 'PATCH', body }) : api('users/', { method: 'POST', body })
    },
    { success: user ? 'User updated' : 'User added', invalidate: [['users']], onSuccess: onClose },
  )
  const errs = fieldErrors(save.error)
  const self = user?.id === me.id
  const toggleOutlet = (id: number) =>
    setForm((f) => ({ ...f, outlets: f.outlets.includes(id) ? f.outlets.filter((x) => x !== id) : [...f.outlets, id] }))
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg" title={user ? `Edit ${user.name}` : 'Add user'}
        footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="user-form" loading={save.isPending}>Save</Button></>}>
        <form id="user-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(form) }} autoComplete="off">
          <Field label="Username" htmlFor="un" error={errs.username} required>
            <Input id="un" value={form.username} autoFocus onChange={(e) => setForm({ ...form, username: e.target.value.trim() })} />
          </Field>
          <Field label="Display name" htmlFor="dn" hint="Shown on receipts and reports.">
            <Input id="dn" value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
          </Field>
          <Field label="Role" htmlFor="ro" error={errs.role}>
            <Select id="ro" value={form.role} disabled={self} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
              <option value="cashier">Cashier</option>
              <option value="manager">Manager</option>
              <option value="owner">Owner</option>
            </Select>
          </Field>
          <Field label={user ? 'New password' : 'Password'} htmlFor="pw" hint={user ? 'Leave empty to keep the current password.' : 'At least 8 characters, not only digits.'} error={errs.password} required={!user}>
            <Input id="pw" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </Field>
          {form.role !== 'cashier' && (
            <Field label={user?.has_pin ? 'New approval PIN' : 'Approval PIN'} htmlFor="pin" hint="4–6 digits. Used to approve voids, refunds and large discounts." error={errs.pin}>
              <Input id="pin" inputMode="numeric" type="password" autoComplete="off" maxLength={6} value={form.pin} onChange={(e) => setForm({ ...form, pin: e.target.value.replace(/\D/g, '') })} />
            </Field>
          )}
          {form.role !== 'owner' && (
            <fieldset className="grid gap-2 sm:col-span-2">
              <legend className="mb-1 text-[13px] font-medium">Outlets</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {outlets.map((o) => <Checkbox key={o.id} label={o.name} checked={form.outlets.includes(o.id)} onChange={() => toggleOutlet(o.id)} />)}
              </div>
              {errs.outlets && <p className="text-[12px] text-destructive">{errs.outlets}</p>}
            </fieldset>
          )}
          <Checkbox label="Account active" checked={form.is_active} disabled={self} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
        </form>
      </DialogContent>
    </Dialog>
  )
}
