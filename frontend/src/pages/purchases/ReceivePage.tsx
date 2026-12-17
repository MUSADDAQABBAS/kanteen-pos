import { ArrowLeft, PackagePlus, Trash2 } from 'lucide-react'
import * as React from 'react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { useAuth } from '@/auth/AuthProvider'
import { PageHeader } from '@/components/layout/PageHeader'
import { OutletSelect } from '@/components/OutletSelect'
import { ProductSearch } from '@/components/ProductSearch'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
import { Alert, EmptyState } from '@/components/ui/states'
import { api, ApiError, errorMessage } from '@/lib/api'
import { fmtMoney, todayISO } from '@/lib/format'
import { useAction } from '@/lib/hooks'
import { D, isDecimalInput, money, moneyStr, sum } from '@/lib/money'
import { useOutletChoice, useSuppliers } from '@/lib/queries'
import type { Product, Purchase } from '@/lib/types'
import { useScanner } from '@/lib/useScanner'

interface Line {
  key: string
  product: Product
  quantity: string
  unit_cost: string
  expiry_date: string
}

export function ReceivePage() {
  const { settings } = useAuth()
  const navigate = useNavigate()
  const [outlet, setOutlet, outlets] = useOutletChoice()
  const suppliers = useSuppliers(true)
  const [supplier, setSupplier] = React.useState<number | ''>('')
  const [invoice, setInvoice] = React.useState('')
  const [date, setDate] = React.useState(todayISO())
  const [notes, setNotes] = React.useState('')
  const [lines, setLines] = React.useState<Line[]>([])
  const [paid, setPaid] = React.useState('')
  const [method, setMethod] = React.useState('cash')
  const [reference, setReference] = React.useState('')
  const qtyRefs = React.useRef(new Map<string, HTMLInputElement>())
  const [focusKey, setFocusKey] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (focusKey) { qtyRefs.current.get(focusKey)?.select(); setFocusKey(null) }
  }, [focusKey])

  const add = React.useCallback((p: Product) => {
    if (p.product_type === 'prepared') { toast.error(`${p.name} is made in the outlet and cannot be purchased.`); return }
    setLines((ls) => {
      const existing = ls.find((l) => l.product.id === p.id)
      if (existing) {
        setFocusKey(existing.key)
        return ls.map((l) => (l === existing ? { ...l, quantity: D(l.quantity || '0').plus(1).toString() } : l))
      }
      const key = `${p.id}-${Date.now()}`
      setFocusKey(key)
      return [...ls, { key, product: p, quantity: '1', unit_cost: p.cost_price && D(p.cost_price).gt(0) ? D(p.cost_price).toDecimalPlaces(2).toString() : '', expiry_date: '' }]
    })
  }, [])

  useScanner(async (code) => {
    try { add(await api<Product>('products/lookup/', { query: { code } })) }
    catch (err) { toast.error(err instanceof ApiError && err.status === 404 ? `No product has barcode ${code}. Add it on the Products page first.` : errorMessage(err)) }
  }, { maxInterval: settings?.scanner_max_interval_ms ?? 35, minLength: settings?.scanner_min_length ?? 4 })

  const lineTotal = (l: Line) => money(D(l.quantity).times(D(l.unit_cost)))
  const total = sum(lines.map(lineTotal))
  const update = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const problems = lines.filter((l) => !D(l.quantity).gt(0) || l.unit_cost === '')
  const save = useAction(
    () => api<Purchase>('purchases/', { method: 'POST', body: {
      outlet: outlet!.id, supplier, invoice_number: invoice, purchase_date: date, notes,
      items: lines.map((l) => ({ product: l.product.id, quantity: l.quantity, unit_cost: l.unit_cost, expiry_date: l.expiry_date || null })),
      paid_amount: paid || '0', payment_method: method, payment_reference: reference,
    } }),
    { success: (p) => `Purchase saved: ${fmtMoney(p.total)} received into stock`, invalidate: [['purchases'], ['stock'], ['suppliers']], onSuccess: () => navigate('/purchases') },
  )
  if (!outlet) return <EmptyState title="No outlet assigned" />
  const canSave = supplier !== '' && lines.length > 0 && problems.length === 0 && D(paid).lte(total)
  return (
    <>
      <PageHeader title="Receive stock" description="Scan items as they come off the delivery, or search by name."
        actions={<Button variant="ghost" asChild><Link to="/purchases"><ArrowLeft /> Back to purchases</Link></Button>} />
      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <Card>
          <CardHeader><CardTitle>Items</CardTitle><span className="text-[12px] text-muted-foreground">Scan a barcode anywhere on this page</span></CardHeader>
          <CardBody className="p-0">
            <div className="border-b border-border p-3"><ProductSearch onPick={add} types={['packaged', 'ingredient']} placeholder="Search or scan to add an item" /></div>
            {lines.length === 0 ? <EmptyState icon={<PackagePlus />} title="No items yet" message="Scan the first item or search for it above." /> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="border-b border-border bg-surface-2 text-[12px] uppercase text-muted-foreground">
                    <th className="px-3 py-2 text-left">Product</th><th className="px-2 text-right">Quantity</th><th className="px-2 text-right">Cost each (Rs)</th>
                    <th className="px-2 text-left">Expiry</th><th className="px-3 text-right">Total</th><th className="w-10" />
                  </tr></thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr key={l.key} className="border-b border-border last:border-0">
                        <td className="px-3 py-2"><p className="font-medium">{l.product.name}</p><p className="text-[12px] text-muted-foreground">{l.product.unit_symbol}</p></td>
                        <td className="px-2"><Input ref={(el) => { if (el) qtyRefs.current.set(l.key, el); else qtyRefs.current.delete(l.key) }} aria-label={`Quantity of ${l.product.name}`}
                          className="num ml-auto w-24 text-right" inputMode="decimal" value={l.quantity}
                          onChange={(e) => isDecimalInput(e.target.value, l.product.allow_decimal ? 3 : 0) && update(l.key, { quantity: e.target.value })} /></td>
                        <td className="px-2"><Input aria-label={`Cost of ${l.product.name}`} className="num ml-auto w-28 text-right" inputMode="decimal" value={l.unit_cost}
                          aria-invalid={l.unit_cost === ''} onChange={(e) => isDecimalInput(e.target.value, 4) && update(l.key, { unit_cost: e.target.value })} /></td>
                        <td className="px-2"><Input aria-label={`Expiry of ${l.product.name}`} type="date" className="w-36" value={l.expiry_date} min={date} onChange={(e) => update(l.key, { expiry_date: e.target.value })} /></td>
                        <td className="num px-3 text-right font-medium">{fmtMoney(lineTotal(l))}</td>
                        <td className="pr-2"><Button size="icon-sm" variant="ghost" aria-label={`Remove ${l.product.name}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 /></Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
        </Card>

        <div className="grid content-start gap-4">
          <Card>
            <CardHeader><CardTitle>Delivery</CardTitle></CardHeader>
            <CardBody className="grid gap-3">
              <OutletSelect value={outlet.id} onChange={setOutlet} outlets={outlets} label="Receive into" className="w-full" />
              <Field label="Supplier" htmlFor="rs" required hint={suppliers.data?.length === 0 ? <>No suppliers yet. <Link className="text-primary underline" to="/suppliers">Add one</Link>.</> : undefined}>
                <Select id="rs" value={supplier} onChange={(e) => setSupplier(e.target.value ? Number(e.target.value) : '')}>
                  <option value="">Choose supplier</option>
                  {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Invoice no." htmlFor="ri"><Input id="ri" value={invoice} onChange={(e) => setInvoice(e.target.value)} /></Field>
                <Field label="Date" htmlFor="rd"><Input id="rd" type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} /></Field>
              </div>
              <Field label="Notes" htmlFor="rn"><Textarea id="rn" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
            </CardBody>
          </Card>
          <Card>
            <CardHeader><CardTitle>Payment</CardTitle></CardHeader>
            <CardBody className="grid gap-3">
              <div className="flex items-baseline justify-between"><span className="text-sm text-muted-foreground">{lines.length} item{lines.length === 1 ? '' : 's'}</span><span className="num text-2xl font-semibold">{fmtMoney(total)}</span></div>
              <Field label="Paid now (Rs)" htmlFor="rp" hint="The rest is added to what you owe this supplier." error={D(paid).gt(total) ? 'More than the purchase total.' : undefined}>
                <div className="flex gap-2">
                  <Input id="rp" className="num" inputMode="decimal" value={paid} onChange={(e) => isDecimalInput(e.target.value) && setPaid(e.target.value)} />
                  <Button variant="secondary" onClick={() => setPaid(moneyStr(total))}>Full</Button>
                </div>
              </Field>
              {D(paid).gt(0) && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Method" htmlFor="rm"><Select id="rm" value={method} onChange={(e) => setMethod(e.target.value)}><option value="cash">Cash</option><option value="bank">Bank transfer</option><option value="cheque">Cheque</option><option value="wallet">Mobile wallet</option></Select></Field>
                  <Field label="Reference" htmlFor="rr"><Input id="rr" value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
                </div>
              )}
              {problems.length > 0 && <Alert tone="warning">Enter a quantity and cost for every item.</Alert>}
              <Button size="lg" disabled={!canSave} loading={save.isPending} onClick={() => save.mutate(undefined)}>Save and add to stock</Button>
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  )
}
