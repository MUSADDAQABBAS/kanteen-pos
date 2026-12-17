import { useQuery } from '@tanstack/react-query'
import { UserPlus } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Checkbox, Field, Input, Select } from '@/components/ui/input'
import { api, type Page } from '@/lib/api'
import { fmtDateTime } from '@/lib/format'
import { fieldErrors, useAction } from '@/lib/hooks'
import type { Outlet, Role } from '@/lib/types'

interface AccountRequest { id: number; username: string; display_name: string; phone: string; message: string; created_at: string }

/** Pending "request an account" submissions, shown above the user list. Nothing shows when there are none. */
export function AccountRequests({ outlets }: { outlets: Outlet[] }) {
  const q = useQuery({ queryKey: ['account-requests'], queryFn: () => api<Page<AccountRequest>>('account-requests/', { query: { status: 'pending' } }) })
  const [open, setOpen] = React.useState<AccountRequest | null>(null)
  if (!q.data?.results.length) return null
  return (
    <Card className="mb-4 border-primary/30">
      <CardHeader><CardTitle className="flex items-center gap-2"><UserPlus className="size-4" /> Account requests waiting for you ({q.data.count})</CardTitle></CardHeader>
      <ul className="divide-y divide-border">
        {q.data.results.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{r.display_name} <span className="font-normal text-muted-foreground">· {r.username}</span></p>
              <p className="text-[13px] text-muted-foreground">{[r.message, r.phone, `asked ${fmtDateTime(r.created_at)}`].filter(Boolean).join(' · ')}</p>
            </div>
            <Button size="sm" onClick={() => setOpen(r)}>Review</Button>
          </li>
        ))}
      </ul>
      {open && <ReviewDialog req={open} outlets={outlets} onClose={() => setOpen(null)} />}
    </Card>
  )
}

function ReviewDialog({ req, outlets, onClose }: { req: AccountRequest; outlets: Outlet[]; onClose: () => void }) {
  const [role, setRole] = React.useState<Role>('cashier')
  const [chosen, setChosen] = React.useState<number[]>([])
  const [pin, setPin] = React.useState('')
  const [note, setNote] = React.useState('')
  const approve = useAction(() => api(`account-requests/${req.id}/approve/`, { method: 'POST', body: { role, outlets: chosen, pin } }),
    { success: `${req.display_name} can now sign in`, invalidate: [['account-requests'], ['users'], ['notifications']], onSuccess: onClose })
  const reject = useAction(() => api(`account-requests/${req.id}/reject/`, { method: 'POST', body: { note } }),
    { success: 'Request rejected', invalidate: [['account-requests'], ['notifications']], onSuccess: onClose })
  const errs = fieldErrors(approve.error)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`${req.display_name} (${req.username})`} description={req.message || 'No message.'}
        footer={<Button loading={approve.isPending} disabled={role !== 'owner' && !chosen.length} onClick={() => approve.mutate(undefined)}>Approve and create account</Button>}>
        <div className="grid gap-3">
          <Field label="Role" htmlFor="ar-role">
            <Select id="ar-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="cashier">Cashier</option><option value="manager">Manager</option><option value="owner">Owner</option>
            </Select>
          </Field>
          {role !== 'owner' && (
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-[13px] font-medium">Outlets</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {outlets.map((o) => <Checkbox key={o.id} label={o.name} checked={chosen.includes(o.id)} onChange={() => setChosen((c) => (c.includes(o.id) ? c.filter((x) => x !== o.id) : [...c, o.id]))} />)}
              </div>
            </fieldset>
          )}
          {role !== 'cashier' && (
            <Field label="Approval PIN (optional)" htmlFor="ar-pin" hint="They can also set it later under My account." error={errs.pin}>
              <Input id="ar-pin" type="password" inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
            </Field>
          )}
          <div className="mt-2 flex items-end gap-2 border-t border-border pt-4">
            <Field label="Or reject, with a reason" htmlFor="ar-note" className="flex-1"><Input id="ar-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Not on staff list" /></Field>
            <Button variant="destructive-soft" loading={reject.isPending} onClick={() => reject.mutate(undefined)}>Reject</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
