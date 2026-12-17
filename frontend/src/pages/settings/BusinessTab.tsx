import { useQuery } from '@tanstack/react-query'
import { Upload, X } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input, Textarea } from '@/components/ui/input'
import { Switch } from '@/components/ui/misc'
import { ErrorState, LoadingRows } from '@/components/ui/states'
import { api } from '@/lib/api'
import { fieldErrors, useAction } from '@/lib/hooks'
import { isDecimalInput } from '@/lib/money'
import type { BusinessSettings } from '@/lib/types'

type Form = Omit<BusinessSettings, 'logo' | 'updated_at' | 'quick_cash_amounts'> & { quick_cash: string }

export function BusinessTab() {
  const q = useQuery({ queryKey: ['settings'], queryFn: () => api<BusinessSettings>('settings/') })
  if (q.isPending) return <LoadingRows rows={8} />
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  return <BusinessForm initial={q.data} />
}

function BusinessForm({ initial }: { initial: BusinessSettings }) {
  const [form, setForm] = React.useState<Form>({ ...initial, quick_cash: initial.quick_cash_amounts.join(', ') })
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }))
  const save = useAction(
    (f: Form) => {
      const { quick_cash, ...rest } = f
      const amounts = quick_cash.split(/[,\s]+/).filter(Boolean).map((s) => Number.parseInt(s, 10))
      return api<BusinessSettings>('settings/', { method: 'PATCH', body: { ...rest, quick_cash_amounts: amounts } })
    },
    { success: 'Settings saved', invalidate: [['settings']] },
  )
  const errs = fieldErrors(save.error)
  const fileRef = React.useRef<HTMLInputElement>(null)
  const logo = useAction(
    (file: File | null) => {
      const fd = new FormData()
      if (file) fd.append('logo', file)
      return api<BusinessSettings>('settings/logo/', { method: 'POST', body: fd })
    },
    { success: 'Logo updated', invalidate: [['settings']] },
  )

  return (
    <form
      className="grid gap-4 xl:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate(form)
      }}
    >
      <Card>
        <CardHeader><CardTitle>Business details</CardTitle></CardHeader>
        <CardBody className="grid gap-3 sm:grid-cols-2">
          <Field label="Business name" htmlFor="bn" error={errs.business_name} className="sm:col-span-2" required>
            <Input id="bn" value={form.business_name} onChange={(e) => set('business_name', e.target.value)} />
          </Field>
          <Field label="Address" htmlFor="addr" className="sm:col-span-2">
            <Input id="addr" value={form.address} onChange={(e) => set('address', e.target.value)} />
          </Field>
          <Field label="Phone" htmlFor="ph"><Input id="ph" value={form.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
          <Field label="Tax number (NTN)" htmlFor="ntn"><Input id="ntn" value={form.tax_number} onChange={(e) => set('tax_number', e.target.value)} /></Field>
          <Field label="Currency symbol" htmlFor="cur" error={errs.currency_symbol}>
            <Input id="cur" value={form.currency_symbol} maxLength={8} onChange={(e) => set('currency_symbol', e.target.value)} />
          </Field>
          <Field label="Sales tax %" htmlFor="tax" hint="Prices include tax. 0 means no tax." error={errs.tax_rate}>
            <Input id="tax" inputMode="decimal" className="num" value={form.tax_rate} onChange={(e) => isDecimalInput(e.target.value) && set('tax_rate', e.target.value)} />
          </Field>
        </CardBody>
      </Card>

      <Card>
        <CardHeader><CardTitle>Receipt</CardTitle></CardHeader>
        <CardBody className="grid gap-3">
          <div className="flex items-center gap-3">
            <div className="flex size-16 items-center justify-center overflow-hidden rounded-md border border-border bg-surface-2">
              {initial.logo ? <img src={initial.logo} alt="Receipt logo" className="max-h-full max-w-full object-contain" /> : <span className="text-[12px] text-muted-foreground">No logo</span>}
            </div>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) logo.mutate(f); e.target.value = '' }} />
            <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()} loading={logo.isPending}><Upload /> Upload logo</Button>
            {initial.logo && <Button variant="ghost" size="sm" onClick={() => logo.mutate(null)}><X /> Remove</Button>}
          </div>
          <p className="text-[12px] text-muted-foreground">PNG, JPG or WEBP up to 1 MB. Black and white prints best on thermal paper.</p>
          <Field label="Header text" htmlFor="rh" hint="Printed under the business name.">
            <Textarea id="rh" rows={2} value={form.receipt_header} onChange={(e) => set('receipt_header', e.target.value)} />
          </Field>
          <Field label="Footer text" htmlFor="rf">
            <Textarea id="rf" rows={2} value={form.receipt_footer} onChange={(e) => set('receipt_footer', e.target.value)} />
          </Field>
        </CardBody>
      </Card>

      <Card>
        <CardHeader><CardTitle>Discounts and cost visibility</CardTitle></CardHeader>
        <CardBody className="grid gap-3 sm:grid-cols-2">
          <Field label="Manager discount limit %" htmlFor="mdl" hint="Of the sale value, without approval." error={errs.manager_discount_limit_pct}>
            <Input id="mdl" inputMode="decimal" className="num" value={form.manager_discount_limit_pct} onChange={(e) => isDecimalInput(e.target.value) && set('manager_discount_limit_pct', e.target.value)} />
          </Field>
          <Field label="Cashier discount limit %" htmlFor="cdl" hint="Above this a manager PIN is needed." error={errs.cashier_discount_limit_pct}>
            <Input id="cdl" inputMode="decimal" className="num" value={form.cashier_discount_limit_pct} onChange={(e) => isDecimalInput(e.target.value) && set('cashier_discount_limit_pct', e.target.value)} />
          </Field>
          <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3 sm:col-span-2">
            <div>
              <p className="text-sm font-medium">Managers can see cost and profit</p>
              <p className="text-[12px] text-muted-foreground">Cashiers never see cost or profit.</p>
            </div>
            <Switch checked={!!form.manager_can_see_cost} onCheckedChange={(v) => set('manager_can_see_cost', v)} aria-label="Managers can see cost and profit" />
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader><CardTitle>Sale screen</CardTitle></CardHeader>
        <CardBody className="grid gap-3 sm:grid-cols-2">
          <Field label="Scanner key interval (ms)" htmlFor="sms" hint="Keys faster than this count as a scan. 20–50 suits most USB scanners." error={errs.scanner_max_interval_ms}>
            <Input id="sms" type="number" min={5} max={200} className="num" value={form.scanner_max_interval_ms} onChange={(e) => set('scanner_max_interval_ms', Number.parseInt(e.target.value || '0', 10))} />
          </Field>
          <Field label="Shortest barcode" htmlFor="sml" error={errs.scanner_min_length}>
            <Input id="sml" type="number" min={1} max={30} className="num" value={form.scanner_min_length} onChange={(e) => set('scanner_min_length', Number.parseInt(e.target.value || '0', 10))} />
          </Field>
          <Field label="Quick cash buttons" htmlFor="qc" hint="Amounts separated by commas." error={errs.quick_cash_amounts}>
            <Input id="qc" className="num" value={form.quick_cash} onChange={(e) => set('quick_cash', e.target.value)} />
          </Field>
          <Field label="Expiry warning (days ahead)" htmlFor="ead" error={errs.expiry_alert_days}>
            <Input id="ead" type="number" min={0} max={365} className="num" value={form.expiry_alert_days ?? 7} onChange={(e) => set('expiry_alert_days', Number.parseInt(e.target.value || '0', 10))} />
          </Field>
        </CardBody>
      </Card>

      <div className="flex justify-end xl:col-span-2">
        <Button type="submit" loading={save.isPending}>Save settings</Button>
      </div>
    </form>
  )
}
