import * as React from 'react'
import { useMe } from '@/auth/AuthProvider'
import { ProductSearch } from '@/components/ProductSearch'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field, Input, Select } from '@/components/ui/input'
import { api } from '@/lib/api'
import { fmtQty } from '@/lib/format'
import { fieldErrors, useAction } from '@/lib/hooks'
import { isDecimalInput } from '@/lib/money'
import type { OutletRef, Product } from '@/lib/types'

type Kind = 'opening' | 'adjustment' | 'waste' | 'usage'
const KIND_HELP: Record<Kind, string> = {
  opening: 'Stock you already had before using the system. Enter the quantity and its cost per unit.',
  adjustment: 'Correct the quantity. Use a negative number to remove stock (counted as a shortage).',
  waste: 'Damaged, expired or spoiled items. Removed at average cost and shown as waste in profit and loss.',
  usage: 'Ingredients used in the kitchen. Not a loss: it is already in the estimated cost of prepared items.',
}

export function AdjustDialog({ outlet, product: initial, onClose }: { outlet: OutletRef; product?: Product; onClose: () => void }) {
  const me = useMe()
  const [product, setProduct] = React.useState<Product | null>(initial ?? null)
  const [kind, setKind] = React.useState<Kind>('waste')
  const [quantity, setQuantity] = React.useState('')
  const [unitCost, setUnitCost] = React.useState('')
  const [reason, setReason] = React.useState('')
  const save = useAction(
    () => api('stock/adjust/', { method: 'POST', body: { outlet: outlet.id, product: product!.id, kind, quantity, unit_cost: kind === 'opening' ? unitCost : null, reason } }),
    { success: 'Stock updated', invalidate: [['stock'], ['movements'], ['products']], onSuccess: onClose },
  )
  const errs = fieldErrors(save.error)
  const kinds: Kind[] = product?.product_type === 'ingredient' ? ['opening', 'adjustment', 'waste', 'usage'] : ['opening', 'adjustment', 'waste']
  const dp = product?.allow_decimal ? 3 : 0
  const validQty = (v: string) => (kind === 'adjustment' ? /^-?\d{0,9}(\.\d{0,3})?$/ : /^\d{0,9}(\.\d{0,3})?$/).test(v) && (dp === 3 || !v.includes('.'))
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Change stock · ${outlet.name}`}
        footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="adj-form" loading={save.isPending} disabled={!product || !quantity || !reason.trim() || (kind === 'opening' && !unitCost && me.permissions.see_cost)}>Save</Button></>}>
        <form id="adj-form" className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined) }}>
          {product ? (
            <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
              <div><p className="font-medium">{product.name}</p><p className="text-[12px] text-muted-foreground">In stock: <span className="num">{fmtQty(product.stock_quantity)}</span> {product.unit_symbol}</p></div>
              {!initial && <Button size="sm" variant="ghost" onClick={() => setProduct(null)}>Change</Button>}
            </div>
          ) : (
            <Field label="Product" htmlFor="adj-p"><ProductSearch id="adj-p" autoFocus onPick={setProduct} types={['packaged', 'ingredient', 'prepared']} /></Field>
          )}
          <Field label="Type of change" htmlFor="adj-k" hint={KIND_HELP[kind]}>
            <Select id="adj-k" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              {kinds.map((k) => <option key={k} value={k}>{{ opening: 'Opening stock', adjustment: 'Adjustment (+/−)', waste: 'Waste', usage: 'Ingredient usage' }[k]}</option>)}
            </Select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={kind === 'adjustment' ? 'Change in quantity' : 'Quantity'} htmlFor="adj-q" error={errs.quantity}>
              <Input id="adj-q" className="num" inputMode="decimal" value={quantity} onChange={(e) => validQty(e.target.value) && setQuantity(e.target.value)} />
            </Field>
            {kind === 'opening' && me.permissions.see_cost && (
              <Field label="Cost per unit (Rs)" htmlFor="adj-c" error={errs.unit_cost}>
                <Input id="adj-c" className="num" inputMode="decimal" value={unitCost} onChange={(e) => isDecimalInput(e.target.value, 4) && setUnitCost(e.target.value)} />
              </Field>
            )}
          </div>
          <Field label="Reason" htmlFor="adj-r" error={errs.reason} hint="Shown in the movement history and audit log.">
            <Input id="adj-r" value={reason} maxLength={255} onChange={(e) => setReason(e.target.value)} placeholder={kind === 'waste' ? 'e.g. Expired 15 Dec' : ''} />
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  )
}
