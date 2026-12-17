import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Clock } from 'lucide-react'
import * as React from 'react'
import { useSearchParams } from 'react-router'
import { useMe } from '@/auth/AuthProvider'
import { DataTable, type Col } from '@/components/DataTable'
import { FilterBar, PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field, Input, Select } from '@/components/ui/input'
import { Alert, EmptyState, ErrorState, LoadingRows } from '@/components/ui/states'
import { api, type Page } from '@/lib/api'
import { fmtDateTime, fmtMoney, titleCase } from '@/lib/format'
import { useAction } from '@/lib/hooks'
import { D } from '@/lib/money'
import { cn } from '@/lib/utils'

interface ShiftRow {
  id: string
  terminal_code: string
  outlet_name: string
  user_name: string
  status: 'open' | 'closed'
  opened_at: string
  closed_at: string | null
  opening_cash: string
  counted_cash: string | null
  expected_cash: string | null
  difference: string | null
  denominations: Record<string, number>
  closing_note: string
  closed_by_name: string | null
  start_sequence: number
}

interface Summary {
  sales_count: number
  voided_count: number
  sales_total: string
  discount_total: string
  refunds_total: string
  payments: Record<string, string>
  refunds: Record<string, string>
  opening_cash: string
  cash_in: string
  cash_out: string
  expected_cash?: string
  cash_movements: { id: number; kind: string; amount: string; reason: string; user_name: string; created_at: string }[]
  shift: ShiftRow
}

export function ShiftsPage() {
  const me = useMe()
  const [params] = useSearchParams()
  const [outlet, setOutlet] = React.useState('')
  const [status, setStatus] = React.useState('')
  const [from, setFrom] = React.useState('')
  const [page, setPage] = React.useState(1)
  const [open, setOpen] = React.useState<string | null>(params.get('shift'))
  React.useEffect(() => setPage(1), [outlet, status, from])
  const list = useQuery({
    queryKey: ['shifts', outlet, status, from, page],
    queryFn: () => api<Page<ShiftRow>>('shifts/', { query: { outlet, status, page, opened_at__gte: from ? `${from}T00:00:00+05:00` : '' } }),
    placeholderData: keepPreviousData,
  })
  const cols: Col<ShiftRow>[] = [
    { id: 'o', header: 'Opened', cell: (s) => <span className="num whitespace-nowrap">{fmtDateTime(s.opened_at)}</span> },
    { id: 't', header: 'Counter', cell: (s) => <span><span className="font-mono">{s.terminal_code}</span> <span className="text-muted-foreground">· {s.outlet_name}</span></span> },
    { id: 'u', header: 'Cashier', cell: (s) => s.user_name },
    { id: 's', header: 'Status', cell: (s) => (s.status === 'open' ? <Badge tone="success">Open</Badge> : <Badge>Closed</Badge>) },
    { id: 'c', header: 'Counted', align: 'right', hideBelow: 'md', cell: (s) => (s.counted_cash ? fmtMoney(s.counted_cash) : '—') },
    { id: 'd', header: 'Difference', align: 'right', cell: (s) => s.difference === null ? '—' : (
      <span className={cn('font-medium', D(s.difference).isNegative() ? 'text-destructive' : D(s.difference).gt(0) ? 'text-warning' : '')}>
        {D(s.difference).isZero() ? 'Exact' : `${D(s.difference).isNegative() ? 'Short ' : 'Over '}${fmtMoney(D(s.difference).abs())}`}
      </span>
    ) },
  ]
  return (
    <>
      <PageHeader title="Shifts" description="Opening float, sales by payment method, cash in and out, and the closing count." />
      <FilterBar>
        {me.outlets.length > 1 && <Field label="Outlet" htmlFor="sho" className="w-44"><Select id="sho" value={outlet} onChange={(e) => setOutlet(e.target.value)}><option value="">All outlets</option>{me.outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field>}
        <Field label="Status" htmlFor="shs" className="w-36"><Select id="shs" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="open">Open</option><option value="closed">Closed</option></Select></Field>
        <Field label="Opened from" htmlFor="shf"><Input id="shf" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
      </FilterBar>
      <Card>
        <DataTable columns={cols} data={list.data?.results} rowKey={(s) => s.id} loading={list.isPending} error={list.error} onRetry={() => list.refetch()}
          onRowClick={(s) => setOpen(s.id)} page={page} total={list.data?.count} onPageChange={setPage}
          empty={<EmptyState icon={<Clock />} title="No shifts yet" message="Shifts are opened on the sale screen." />} />
      </Card>
      {open && <ShiftDialog id={open} onClose={() => setOpen(null)} />}
    </>
  )
}

const NOTES = [5000, 1000, 500, 100, 50, 20, 10, 5, 2, 1]

function ShiftDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const me = useMe()
  const q = useQuery({ queryKey: ['shift-summary', id], queryFn: () => api<Summary>(`shifts/${id}/summary/`) })
  const [closing, setClosing] = React.useState(false)
  const [counts, setCounts] = React.useState<Record<number, string>>({})
  const [note, setNote] = React.useState('')
  const counted = NOTES.reduce((a, n) => a.plus(D(n).times(D(counts[n] || 0))), D(0))
  const close = useAction(() => api(`shifts/${id}/close/`, { method: 'POST', body: {
    denominations: Object.fromEntries(Object.entries(counts).filter(([, v]) => v).map(([k, v]) => [k, Number.parseInt(v, 10)])),
    last_sequence: 0, note: note || 'Closed from back office',
  } }), { success: 'Shift closed', invalidate: [['shifts'], ['shift-summary', id]], onSuccess: () => setClosing(false) })
  const s = q.data
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg" title={s ? `${s.shift.terminal_code} · ${s.shift.user_name}` : 'Shift'} description={s ? `${s.shift.outlet_name} · opened ${fmtDateTime(s.shift.opened_at)}${s.shift.closed_at ? ` · closed ${fmtDateTime(s.shift.closed_at)}` : ''}` : undefined}
        footer={s?.shift.status === 'open' && me.role !== 'cashier' && !closing ? <Button variant="secondary" onClick={() => setClosing(true)}>Close this shift</Button> : undefined}>
        {q.isPending ? <LoadingRows /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : s && (closing ? (
          <div className="grid gap-3">
            <Alert tone="warning">Close a shift here only if the cashier cannot (left without closing). Any sales still stored on that counter will need review when they arrive.</Alert>
            <div className="grid grid-cols-2 gap-2">
              {NOTES.map((n) => (
                <label key={n} className="flex items-center gap-2 text-sm"><span className="num w-14 text-right">{n}</span>×
                  <Input aria-label={`${n} rupee`} className="num h-9 w-20 text-right" inputMode="numeric" value={counts[n] ?? ''} onChange={(e) => /^\d{0,5}$/.test(e.target.value) && setCounts({ ...counts, [n]: e.target.value })} /></label>
              ))}
            </div>
            <Input placeholder="Note" value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="flex items-center justify-between"><span className="num font-semibold">Counted {fmtMoney(counted)}</span><Button loading={close.isPending} onClick={() => close.mutate(undefined)}>Close shift</Button></div>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-sm">
              <dt className="text-muted-foreground">Sales</dt><dd className="num text-right">{s.sales_count} · {fmtMoney(s.sales_total)}</dd>
              <dt className="text-muted-foreground">Voided sales</dt><dd className="num text-right">{s.voided_count}</dd>
              <dt className="text-muted-foreground">Discounts</dt><dd className="num text-right">{fmtMoney(s.discount_total)}</dd>
              <dt className="text-muted-foreground">Refunds</dt><dd className="num text-right">{fmtMoney(s.refunds_total)}</dd>
              {Object.entries(s.payments).filter(([, v]) => D(v).gt(0)).map(([k, v]) => <React.Fragment key={k}><dt className="text-muted-foreground">{titleCase(k)}</dt><dd className="num text-right">{fmtMoney(v)}</dd></React.Fragment>)}
            </dl>
            <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-sm">
              <dt className="text-muted-foreground">Opening cash</dt><dd className="num text-right">{fmtMoney(s.opening_cash)}</dd>
              <dt className="text-muted-foreground">Cash in</dt><dd className="num text-right">{fmtMoney(s.cash_in)}</dd>
              <dt className="text-muted-foreground">Cash out</dt><dd className="num text-right">{fmtMoney(s.cash_out)}</dd>
              <dt className="text-muted-foreground">Cash refunds</dt><dd className="num text-right">{fmtMoney(s.refunds.cash ?? '0')}</dd>
              <dt className="font-medium">Expected cash</dt><dd className="num text-right font-medium">{s.expected_cash ? fmtMoney(s.expected_cash) : <span className="text-muted-foreground">after the count</span>}</dd>
              {s.shift.counted_cash && <><dt className="font-medium">Counted</dt><dd className="num text-right font-medium">{fmtMoney(s.shift.counted_cash)}</dd>
                <dt className="font-medium">Difference</dt><dd className={cn('num text-right font-semibold', D(s.shift.difference).isNegative() && 'text-destructive')}>{fmtMoney(s.shift.difference)}</dd></>}
            </dl>
            {Object.keys(s.shift.denominations).length > 0 && (
              <p className="text-[13px] text-muted-foreground sm:col-span-2">Count: {Object.entries(s.shift.denominations).sort((a, b) => Number(b[0]) - Number(a[0])).map(([k, v]) => `${v} × ${k}`).join(', ')}{s.shift.closing_note ? ` · ${s.shift.closing_note}` : ''}{s.shift.closed_by_name ? ` · closed by ${s.shift.closed_by_name}` : ''}</p>
            )}
            {s.cash_movements.length > 0 && (
              <div className="sm:col-span-2">
                <p className="mb-1 text-[12px] font-semibold uppercase text-muted-foreground">Cash in and out</p>
                {s.cash_movements.map((m) => <p key={m.id} className="flex justify-between text-sm"><span>{fmtDateTime(m.created_at)} · {m.kind === 'in' ? 'In' : 'Out'} · {m.reason} ({m.user_name})</span><span className="num">{fmtMoney(m.amount)}</span></p>)}
              </div>
            )}
          </div>
        ))}
      </DialogContent>
    </Dialog>
  )
}
