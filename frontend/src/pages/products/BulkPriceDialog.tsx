import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field, Input, Select } from '@/components/ui/input'
import { api } from '@/lib/api'
import { useAction } from '@/lib/hooks'

export function BulkPriceDialog({ ids, onClose }: { ids: number[]; onClose: () => void }) {
  const [mode, setMode] = React.useState<'percent' | 'amount' | 'set'>('percent')
  const [value, setValue] = React.useState('')
  const [roundTo, setRoundTo] = React.useState('1')
  const run = useAction(
    () => api<{ changed: number }>('products/bulk_price/', { method: 'POST', body: { product_ids: ids, mode, value, round_to: roundTo || null } }),
    { success: (r) => `${r.changed} price${r.changed === 1 ? '' : 's'} changed`, invalidate: [['products']], onSuccess: onClose },
  )
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm" title={`Change price of ${ids.length} product${ids.length === 1 ? '' : 's'}`}
        description="Every change is saved in price history and the audit log. Past sales keep their original prices."
        footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!value} loading={run.isPending} onClick={() => run.mutate(undefined)}>Apply</Button></>}>
        <div className="grid gap-3">
          <Field label="Change" htmlFor="bm">
            <Select id="bm" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
              <option value="percent">Increase or decrease by %</option>
              <option value="amount">Increase or decrease by Rs</option>
              <option value="set">Set a new price</option>
            </Select>
          </Field>
          <Field label={mode === 'percent' ? 'Percent (use - to lower)' : mode === 'amount' ? 'Amount in Rs (use - to lower)' : 'New price (Rs)'} htmlFor="bv">
            <Input id="bv" className="num" inputMode="decimal" value={value} autoFocus onChange={(e) => /^-?\d{0,7}(\.\d{0,2})?$/.test(e.target.value) && setValue(e.target.value)} />
          </Field>
          <Field label="Round to nearest Rs" htmlFor="br" hint="e.g. 5 makes 47 → 45 and 48 → 50. Empty = no rounding.">
            <Input id="br" className="num" inputMode="decimal" value={roundTo} onChange={(e) => /^\d{0,5}(\.\d{0,2})?$/.test(e.target.value) && setRoundTo(e.target.value)} />
          </Field>
        </div>
      </DialogContent>
    </Dialog>
  )
}
