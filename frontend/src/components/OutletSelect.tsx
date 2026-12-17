import { Field, Select } from '@/components/ui/input'
import type { OutletRef } from '@/lib/types'

export function OutletSelect({ value, onChange, outlets, label = 'Outlet', allowAll = false, className }: {
  value: number | null; onChange: (id: number) => void; outlets: OutletRef[]; label?: string; allowAll?: boolean; className?: string
}) {
  if (outlets.length <= 1 && !allowAll) {
    return (
      <p className="flex h-9 items-center gap-1.5 self-end text-sm text-muted-foreground">
        {label}: <span className="font-medium text-foreground">{outlets[0]?.name ?? 'No outlet assigned'}</span>
      </p>
    )
  }
  return (
    <Field label={label} htmlFor="outlet-select" className={className ?? 'w-52'}>
      <Select id="outlet-select" value={value ?? 0} onChange={(e) => onChange(Number(e.target.value))}>
        {allowAll && <option value={0}>All outlets</option>}
        {outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </Select>
    </Field>
  )
}
