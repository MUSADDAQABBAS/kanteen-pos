import { Download, FileUp } from 'lucide-react'
import * as React from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Alert } from '@/components/ui/states'
import { api, download, errorMessage } from '@/lib/api'
import { fmtMoney } from '@/lib/format'
import { useAction } from '@/lib/hooks'

interface Preview {
  rows: { line: number; name: string; action: 'create' | 'update' | 'error'; errors: string[]; sale_price: string; barcodes: string[] }[]
  summary: { create: number; update: number; error: number }
}

export function ImportDialog({ onClose }: { onClose: () => void }) {
  const [file, setFile] = React.useState<File | null>(null)
  const [preview, setPreview] = React.useState<Preview | null>(null)
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const form = (f: File) => { const fd = new FormData(); fd.append('file', f); return fd }

  const choose = async (f: File) => {
    setFile(f); setPreview(null); setError(''); setBusy(true)
    try { setPreview(await api<Preview>('products/import_preview/', { method: 'POST', body: form(f) })) }
    catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }
  const commit = useAction(() => api<{ created: number; updated: number }>('products/import_commit/', { method: 'POST', body: form(file!) }), {
    success: (r) => `Imported: ${r.created} new, ${r.updated} updated`, invalidate: [['products'], ['categories']], onSuccess: onClose,
  })
  const ok = preview && preview.summary.error === 0
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="xl" title="Import products from CSV"
        description="Rows with a matching SKU or barcode are updated; others are added. Nothing is saved until you confirm."
        footer={<>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={!ok} loading={commit.isPending} onClick={() => commit.mutate(undefined)}>
            {preview ? `Import ${preview.summary.create + preview.summary.update} products` : 'Import'}
          </Button>
        </>}>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <input ref={inputRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void choose(f); e.target.value = '' }} />
          <Button variant="secondary" onClick={() => inputRef.current?.click()} loading={busy}><FileUp /> {file ? 'Choose another file' : 'Choose CSV file'}</Button>
          {file && <span className="text-sm text-muted-foreground">{file.name}</span>}
          <Button variant="link" className="ml-auto" onClick={() => void download('/api/products/import_template/')}><Download className="size-4" /> Download template</Button>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        {preview && (
          <>
            <div className="mb-3 flex flex-wrap gap-2 text-sm">
              <Badge tone="success">{preview.summary.create} new</Badge>
              <Badge tone="outline">{preview.summary.update} updated</Badge>
              {preview.summary.error > 0 && <Badge tone="danger">{preview.summary.error} with errors</Badge>}
            </div>
            {preview.summary.error > 0 && <Alert tone="warning" className="mb-3">Fix the rows marked with errors in your file, then choose it again. Nothing has been imported.</Alert>}
            <div className="max-h-[50vh] overflow-y-auto rounded-md border border-border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-surface-2"><tr className="text-left text-[12px] uppercase text-muted-foreground">
                  <th className="px-3 py-2">Row</th><th className="px-3">Name</th><th className="px-3 text-right">Price</th><th className="px-3">Result</th>
                </tr></thead>
                <tbody>
                  {preview.rows.map((r) => (
                    <tr key={r.line} className="border-t border-border align-top">
                      <td className="num px-3 py-1.5 text-muted-foreground">{r.line}</td>
                      <td className="px-3 py-1.5">{r.name || <span className="text-muted-foreground">(no name)</span>}</td>
                      <td className="num px-3 py-1.5 text-right">{r.sale_price ? fmtMoney(r.sale_price, { symbol: false }) : '—'}</td>
                      <td className="px-3 py-1.5">
                        {r.action === 'error' ? (
                          <ul className="text-destructive">{r.errors.map((e) => <li key={e}>{e}</li>)}</ul>
                        ) : <Badge tone={r.action === 'create' ? 'success' : 'outline'}>{r.action === 'create' ? 'New' : 'Update'}</Badge>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
