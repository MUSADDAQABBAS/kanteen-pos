import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { CloudAlert } from 'lucide-react'
import * as React from 'react'
import { DataTable, type Col } from '@/components/DataTable'
import { FilterBar, PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field, Input, Select } from '@/components/ui/input'
import { Alert, EmptyState } from '@/components/ui/states'
import { api, type Page } from '@/lib/api'
import { fmtDateTime, fmtMoney, fmtQty } from '@/lib/format'
import { useAction } from '@/lib/hooks'

interface Issue {
  id: number
  sale_id: string
  terminal_code: string
  outlet_name: string
  receipt_no: string
  submitted_by_name: string
  payload: { sold_at?: string; items?: { product: number; quantity: string; unit_price: string }[]; payments?: { method: string; amount: string; reference: string }[]; total?: string }
  lines: { name: string; quantity: string; unit_price: string }[]
  error: string
  total: string | null
  status: 'open' | 'accepted' | 'dismissed'
  resolution_note: string
  resolved_by_name: string | null
  resolved_at: string | null
  created_at: string
}

export function SyncIssuesPage() {
  const [status, setStatus] = React.useState('open')
  const [page, setPage] = React.useState(1)
  const [open, setOpen] = React.useState<Issue | null>(null)
  const list = useQuery({ queryKey: ['sync-issues', status, page], queryFn: () => api<Page<Issue>>('sync-issues/', { query: { status, page } }), placeholderData: keepPreviousData })
  const cols: Col<Issue>[] = [
    { id: 'r', header: 'Receipt', cell: (i) => <span className="font-mono text-[13px]">{i.receipt_no}</span> },
    { id: 'w', header: 'Sold', cell: (i) => <span className="num whitespace-nowrap">{fmtDateTime(i.payload.sold_at ?? i.created_at)}</span> },
    { id: 'c', header: 'Cashier', hideBelow: 'md', cell: (i) => `${i.submitted_by_name} · ${i.terminal_code}` },
    { id: 'e', header: 'Why it was refused', cell: (i) => <span className="line-clamp-2">{i.error}</span> },
    { id: 's', header: 'Status', cell: (i) => <Badge tone={i.status === 'open' ? 'danger' : i.status === 'accepted' ? 'success' : 'neutral'}>{{ open: 'Needs review', accepted: 'Accepted', dismissed: 'Dismissed' }[i.status]}</Badge> },
    { id: 't', header: 'Total', align: 'right', cell: (i) => fmtMoney(i.total ?? i.payload.total) },
  ]
  return (
    <>
      <PageHeader title="Sales to review" description="Sales made offline that the server could not accept. Nothing is discarded: retry them or record what happened." />
      <FilterBar>
        <Field label="Show" htmlFor="si-s" className="w-44"><Select id="si-s" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }}><option value="open">Needs review</option><option value="accepted">Accepted</option><option value="dismissed">Dismissed</option><option value="">All</option></Select></Field>
      </FilterBar>
      <Card>
        <DataTable columns={cols} data={list.data?.results} rowKey={(i) => i.id} loading={list.isPending} error={list.error} onRetry={() => list.refetch()}
          onRowClick={setOpen} page={page} total={list.data?.count} onPageChange={setPage}
          empty={<EmptyState icon={<CloudAlert />} title={status === 'open' ? 'Nothing to review' : 'No sales here'} message={status === 'open' ? 'Every offline sale was accepted.' : undefined} />} />
      </Card>
      {open && <IssueDialog issue={open} onClose={() => setOpen(null)} />}
    </>
  )
}

function IssueDialog({ issue, onClose }: { issue: Issue; onClose: () => void }) {
  const [note, setNote] = React.useState('')
  const retry = useAction(() => api<{ receipt_no: string }>(`sync-issues/${issue.id}/retry/`, { method: 'POST' }), {
    success: (r) => `Accepted as ${r.receipt_no}`, invalidate: [['sync-issues'], ['sales']], onSuccess: onClose,
  })
  const dismiss = useAction(() => api(`sync-issues/${issue.id}/dismiss/`, { method: 'POST', body: { note } }), {
    success: 'Recorded as dismissed', invalidate: [['sync-issues']], onSuccess: onClose,
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg" title={`Sale ${issue.receipt_no}`} description={`${issue.outlet_name} · ${issue.terminal_code} · ${issue.submitted_by_name} · sold ${fmtDateTime(issue.payload.sold_at ?? issue.created_at)}`}>
        <Alert tone={issue.status === 'open' ? 'danger' : 'neutral'} title="Refused because">{issue.error}</Alert>
        <table className="mt-3 w-full text-sm">
          <thead><tr className="border-b border-border text-left text-[12px] uppercase text-muted-foreground"><th className="py-2">Item</th><th className="text-right">Qty</th><th className="text-right">Price</th></tr></thead>
          <tbody>{issue.lines.map((i, n) => <tr key={n} className="border-b border-border"><td className="py-1.5">{i.name}</td><td className="num text-right">{fmtQty(i.quantity)}</td><td className="num text-right">{fmtMoney(i.unit_price)}</td></tr>)}</tbody>
        </table>
        <p className="mt-2 text-sm">Payments: {issue.payload.payments?.map((p) => `${p.method} ${fmtMoney(p.amount)}${p.reference ? ` (${p.reference})` : ''}`).join(', ')}</p>
        {issue.status === 'open' ? (
          <div className="mt-4 grid gap-3 border-t border-border pt-4">
            <p className="text-sm text-muted-foreground">Retry after fixing the cause (for example a closed shift or a product that was switched off). If the sale cannot be accepted, dismiss it and note how the money was handled.</p>
            <div className="flex flex-wrap items-end gap-2">
              <Button loading={retry.isPending} onClick={() => retry.mutate(undefined)}>Retry and accept</Button>
              <Field label="Or dismiss with a note" htmlFor="si-note" className="min-w-64 flex-1"><Input id="si-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Cash returned to customer" /></Field>
              <Button variant="destructive-soft" disabled={!note.trim()} loading={dismiss.isPending} onClick={() => dismiss.mutate(undefined)}>Dismiss</Button>
            </div>
          </div>
        ) : <p className="mt-4 text-sm">{issue.status === 'accepted' ? 'Accepted' : 'Dismissed'} by {issue.resolved_by_name} on {fmtDateTime(issue.resolved_at)}: {issue.resolution_note}</p>}
      </DialogContent>
    </Dialog>
  )
}
