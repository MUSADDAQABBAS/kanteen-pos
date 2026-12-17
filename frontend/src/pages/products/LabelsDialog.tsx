import JsBarcode from 'jsbarcode'
import { Printer } from 'lucide-react'
import * as React from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Alert } from '@/components/ui/states'
import { fmtMoney } from '@/lib/format'
import type { Product } from '@/lib/types'

function BarcodeSvg({ code }: { code: string }) {
  const ref = React.useRef<SVGSVGElement>(null)
  React.useEffect(() => {
    if (ref.current) JsBarcode(ref.current, code, { format: 'CODE128', height: 34, width: 1.4, fontSize: 11, margin: 0, displayValue: true })
  }, [code])
  return <svg ref={ref} className="max-w-full" />
}

function Label({ p }: { p: Product }) {
  return (
    <div className="label flex flex-col items-center justify-center overflow-hidden bg-white px-1 text-center text-black" style={{ width: '50mm', height: '25mm' }}>
      <div className="w-full truncate text-[9pt] font-semibold leading-tight">{p.name}</div>
      <BarcodeSvg code={p.barcodes[0]!} />
      {p.product_type !== 'ingredient' && <div className="num text-[9pt] font-semibold leading-tight">{fmtMoney(p.sale_price)}</div>}
    </div>
  )
}

/** Code 128 labels, 50 × 25 mm, printed through the browser print dialog. */
export function LabelsDialog({ products, onClose }: { products: Product[]; onClose: () => void }) {
  const withCode = products.filter((p) => p.barcodes.length > 0)
  const missing = products.length - withCode.length
  const [copies, setCopies] = React.useState<Record<number, number>>(() => Object.fromEntries(withCode.map((p) => [p.id, 1])))
  const labels = withCode.flatMap((p) => Array.from({ length: copies[p.id] ?? 0 }, (_, i) => ({ p, key: `${p.id}-${i}` })))
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg" title="Print barcode labels" description="50 × 25 mm Code 128 labels. Pick the label printer and paper size in the print dialog."
        footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button disabled={labels.length === 0} onClick={() => window.print()}><Printer /> Print {labels.length} label{labels.length === 1 ? '' : 's'}</Button></>}>
        {missing > 0 && <Alert tone="warning" className="mb-3">{missing} selected product{missing === 1 ? ' has' : 's have'} no barcode. Open the product and create an internal barcode first.</Alert>}
        <ul className="divide-y divide-border">
          {withCode.map((p) => (
            <li key={p.id} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{p.name}</p><p className="font-mono text-[12px] text-muted-foreground">{p.barcodes[0]}</p></div>
              <label className="text-[13px] text-muted-foreground" htmlFor={`c-${p.id}`}>Copies</label>
              <Input id={`c-${p.id}`} type="number" min={0} max={500} className="num w-20" value={copies[p.id] ?? 0}
                onChange={(e) => setCopies({ ...copies, [p.id]: Math.max(0, Math.min(500, Number.parseInt(e.target.value || '0', 10))) })} />
            </li>
          ))}
        </ul>
        {withCode[0] && <div className="mt-4 rounded-md border border-dashed border-border-strong p-3"><p className="mb-2 text-[12px] text-muted-foreground">Preview</p><div className="inline-block border border-border"><Label p={withCode[0]} /></div></div>}
        {createPortal(
          <div className="print-area hidden print:block">
            <style>{'@page { size: 50mm 25mm; margin: 0 } .label { page-break-after: always }'}</style>
            {labels.map(({ p, key }) => <Label key={key} p={p} />)}
          </div>,
          document.body,
        )}
      </DialogContent>
    </Dialog>
  )
}
