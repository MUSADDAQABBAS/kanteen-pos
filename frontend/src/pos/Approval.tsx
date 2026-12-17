import { useQuery } from '@tanstack/react-query'
import { Field, Input, Select } from '@/components/ui/input'
import { api } from '@/lib/api'

export interface ApprovalValue {
  username: string
  pin: string
}

/** Manager picks their name and types their PIN on the cashier's screen. */
export function ApprovalFields({ outletId, value, onChange, label = 'Manager approval' }: {
  outletId: number; value: ApprovalValue; onChange: (v: ApprovalValue) => void; label?: string
}) {
  const approvers = useQuery({
    queryKey: ['approvers', outletId],
    queryFn: () => api<{ username: string; name: string; role: string }[]>('auth/approvers/', { query: { outlet: outletId } }),
    staleTime: 60_000,
  })
  return (
    <fieldset className="grid gap-3 rounded-md border border-warning/40 bg-warning-soft/50 p-3">
      <legend className="px-1 text-[13px] font-semibold text-warning-soft-foreground">{label}</legend>
      <div className="grid grid-cols-[1fr_8rem] gap-3">
        <Field label="Manager" htmlFor="ap-user">
          <Select id="ap-user" value={value.username} onChange={(e) => onChange({ ...value, username: e.target.value })}>
            <option value="">Choose</option>
            {approvers.data?.map((a) => <option key={a.username} value={a.username}>{a.name}</option>)}
          </Select>
        </Field>
        <Field label="PIN" htmlFor="ap-pin">
          <Input id="ap-pin" type="password" inputMode="numeric" autoComplete="off" maxLength={6} className="num h-9 text-center tracking-[0.3em]"
            value={value.pin} onChange={(e) => onChange({ ...value, pin: e.target.value.replace(/\D/g, '') })} />
        </Field>
      </div>
      {approvers.data?.length === 0 && <p className="text-[12px]">No manager at this outlet has set a PIN yet. They can set one under My account.</p>}
    </fieldset>
  )
}

export const approvalReady = (a: ApprovalValue) => !!a.username && a.pin.length >= 4
