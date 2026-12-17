import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Download, FileSpreadsheet, Printer } from 'lucide-react'
import * as React from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { useAuth, useMe } from '@/auth/AuthProvider'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, Input, Select } from '@/components/ui/input'
import { EmptyState, ErrorState, LoadingRows } from '@/components/ui/states'
import { api, download, errorMessage } from '@/lib/api'
import { fmtDate, fmtDateTime, fmtMoney, fmtPct, fmtQty, todayISO } from '@/lib/format'
import { D } from '@/lib/money'
import { cn } from '@/lib/utils'

interface ReportMeta { key: string; title: string; group: string; dated: boolean }
interface Column { key: string; label: string; kind: string }
interface ReportData {
  key: string; title: string; date_from: string; date_to: string; columns: Column[]
  rows: Record<string, string | number | null>[]; totals: Record<string, string | number>; notes: string[]
  extra: { previous_from?: string; previous_to?: string; ingredients?: { name: string; outlet: string; quantity: string; value: string }[] }
}

function startOfWeek(): string {
  const d = new Date(`${todayISO()}T12:00:00`)
  const day = (d.getDay() + 6) % 7
  return todayISO(-day)
}
const PRESETS: [string, () => [string, string]][] = [
  ['Today', () => [todayISO(), todayISO()]],
  ['Yesterday', () => [todayISO(-1), todayISO(-1)]],
  ['This week', () => [startOfWeek(), todayISO()]],
  ['This month', () => [`${todayISO().slice(0, 8)}01`, todayISO()]],
  ['Last 30 days', () => [todayISO(-29), todayISO()]],
]

export function formatCell(v: unknown, kind: string): React.ReactNode {
  if (v === null || v === undefined || v === '') return '—'
  switch (kind) {
    case 'money': return fmtMoney(String(v), { symbol: false })
    case 'qty': return fmtQty(String(v))
    case 'int': return String(v)
    case 'pct': return fmtPct(String(v))
    case 'date': return fmtDate(String(v))
    case 'datetime': return fmtDateTime(String(v))
    default: return String(v)
  }
}
const isNum = (k: string) => ['money', 'qty', 'int', 'pct'].includes(k)

export function ReportsPage() {
  const me = useMe()
  const { settings } = useAuth()
  const [params, setParams] = useSearchParams()
  const reports = useQuery({ queryKey: ['report-list'], queryFn: () => api<ReportMeta[]>('reports/') })
  const key = params.get('r') ?? reports.data?.[0]?.key ?? ''
  const from = params.get('from') ?? todayISO()
  const to = params.get('to') ?? todayISO()
  const outlet = params.get('outlet') ?? ''
  const set = (patch: Record<string, string>) => setParams({ r: key, from, to, outlet, ...patch }, { replace: true })
  const query = { date_from: from, date_to: to, outlet }
  const data = useQuery({
    queryKey: ['report', key, from, to, outlet],
    queryFn: () => api<ReportData>(`reports/${key}/`, { query, timeoutMs: 60000 }),
    enabled: !!key, placeholderData: keepPreviousData,
  })
  const [printing, setPrinting] = React.useState(false)
  React.useEffect(() => {
    if (!printing) return
    requestAnimationFrame(() => requestAnimationFrame(() => { window.print(); setPrinting(false) }))
  }, [printing])
  const meta = reports.data?.find((r) => r.key === key)
  const groups = [...new Set(reports.data?.map((r) => r.group))]
  const exp = (format: 'csv' | 'xlsx') => download(`/api/reports/${key}/`, { ...query, export: format }).catch((e) => toast.error(errorMessage(e)))
  const outletName = me.outlets.find((o) => String(o.id) === outlet)?.name ?? 'All outlets'

  return (
    <>
      <PageHeader title="Reports" description="Figures for any period and outlet. Export to CSV or Excel, or print."
        actions={<>
          <Button variant="secondary" disabled={!data.data} onClick={() => setPrinting(true)}><Printer /> Print</Button>
          <Button variant="secondary" disabled={!key} onClick={() => void exp('csv')}><Download /> CSV</Button>
          <Button variant="secondary" disabled={!key} onClick={() => void exp('xlsx')}><FileSpreadsheet /> Excel</Button>
        </>} />
      <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
        <nav aria-label="Reports" className="lg:sticky lg:top-0 lg:self-start">
          <Select aria-label="Choose report" className="lg:hidden" value={key} onChange={(e) => set({ r: e.target.value })}>
            {reports.data?.map((r) => <option key={r.key} value={r.key}>{r.title}</option>)}
          </Select>
          <div className="hidden lg:block">
            {groups.map((g) => (
              <div key={g} className="mb-3">
                <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{g}</p>
                {reports.data?.filter((r) => r.group === g).map((r) => (
                  <button key={r.key} onClick={() => set({ r: r.key })} aria-current={r.key === key ? 'page' : undefined}
                    className={cn('block w-full rounded-md px-2 py-1.5 text-left text-sm', r.key === key ? 'bg-primary-soft font-medium text-primary-soft-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
                    {r.title}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </nav>
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-end gap-2">
            {meta?.dated !== false && <>
              <div className="flex flex-wrap gap-1">
                {PRESETS.map(([label, fn]) => {
                  const [f, t] = fn()
                  return <Button key={label} size="sm" variant={f === from && t === to ? 'soft' : 'ghost'} onClick={() => set({ from: f, to: t })}>{label}</Button>
                })}
              </div>
              <Field label="From" htmlFor="rf"><Input id="rf" type="date" value={from} max={to} onChange={(e) => e.target.value && set({ from: e.target.value })} /></Field>
              <Field label="To" htmlFor="rt"><Input id="rt" type="date" value={to} min={from} onChange={(e) => e.target.value && set({ to: e.target.value })} /></Field>
            </>}
            {me.outlets.length > 1 && <Field label="Outlet" htmlFor="ro" className="w-44"><Select id="ro" value={outlet} onChange={(e) => set({ outlet: e.target.value })}><option value="">All outlets</option>{me.outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field>}
          </div>
          <Card className={cn(data.isFetching && 'opacity-70')}>
            {reports.data?.length === 0 ? <EmptyState title="No reports available" /> : data.isPending ? <LoadingRows rows={8} /> : data.error ? <ErrorState error={data.error} onRetry={() => data.refetch()} /> : data.data && (
              key === 'pnl' ? <PnlView d={data.data} /> : <ReportTable d={data.data} />
            )}
          </Card>
          {data.data?.notes.map((n) => <p key={n} className="mt-2 text-[13px] text-muted-foreground">{n}</p>)}
          {data.data?.extra.ingredients && data.data.extra.ingredients.length > 0 && (
            <Card className="mt-4">
              <p className="border-b border-border px-4 py-2 text-sm font-semibold">Ingredients used</p>
              <table className="w-full text-sm"><tbody>{data.data.extra.ingredients.map((i, n) => (
                <tr key={n} className="border-b border-border last:border-0"><td className="px-4 py-1.5">{i.name}</td><td className="text-muted-foreground">{i.outlet}</td><td className="num px-4 text-right">{fmtQty(i.quantity)}</td><td className="num px-4 text-right">{fmtMoney(i.value, { symbol: false })}</td></tr>
              ))}</tbody></table>
            </Card>
          )}
        </div>
      </div>
      {printing && data.data && createPortal(
        <div className="print-area hidden bg-white p-6 text-black print:block">
          <style>{'@page { size: A4 landscape; margin: 10mm }'}</style>
          <p className="text-sm">{settings?.business_name} · {outletName}</p>
          <h1 className="text-lg font-bold">{data.data.title}</h1>
          <p className="mb-3 text-sm">{meta?.dated === false ? `As of ${fmtDateTime(new Date().toISOString())}` : `${fmtDate(data.data.date_from)} – ${fmtDate(data.data.date_to)}`}</p>
          {key === 'pnl' ? <PnlView d={data.data} /> : <ReportTable d={data.data} print />}
          {data.data.notes.map((n) => <p key={n} className="mt-2 text-xs">{n}</p>)}
        </div>, document.body)}
    </>
  )
}

function ReportTable({ d, print }: { d: ReportData; print?: boolean }) {
  if (!d.rows.length) return <EmptyState title="Nothing in this period" message="Try a wider date range or another outlet." />
  return (
    <div className={cn(!print && 'max-h-[70vh] overflow-auto')}>
      <table className="w-full border-collapse text-sm">
        <thead className={cn(!print && 'sticky top-0')}>
          <tr className="border-b border-border">
            {d.columns.map((c) => <th key={c.key} scope="col" className={cn('bg-surface-2 px-3 py-2 text-[12px] font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap', isNum(c.kind) ? 'text-right' : 'text-left')}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {d.rows.map((r, i) => (
            <tr key={i} className="border-b border-border last:border-0">
              {d.columns.map((c) => {
                const v = r[c.key]
                const neg = isNum(c.kind) && v !== null && D(String(v ?? 0)).isNegative()
                return <td key={c.key} className={cn('px-3 py-1.5', isNum(c.kind) && 'num text-right whitespace-nowrap', neg && 'text-destructive')}>{formatCell(v, c.kind)}</td>
              })}
            </tr>
          ))}
        </tbody>
        {Object.keys(d.totals).length > 0 && (
          <tfoot>
            <tr className="border-t-2 border-border-strong font-semibold">
              {d.columns.map((c, i) => <td key={c.key} className={cn('px-3 py-2', isNum(c.kind) && 'num text-right whitespace-nowrap')}>{i === 0 ? 'Total' : c.key in d.totals ? formatCell(d.totals[c.key], c.kind) : ''}</td>)}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  )
}

function PnlView({ d }: { d: ReportData }) {
  return (
    <table className="w-full text-sm">
      <thead><tr className="border-b border-border text-[12px] uppercase tracking-wide text-muted-foreground">
        <th className="px-4 py-2 text-left">{fmtDate(d.date_from)} – {fmtDate(d.date_to)}</th>
        <th className="px-4 text-right">This period</th>
        <th className="hidden px-4 text-right sm:table-cell print:table-cell">Previous ({fmtDate(d.extra.previous_from)} – {fmtDate(d.extra.previous_to)})</th>
        <th className="hidden px-4 text-right sm:table-cell print:table-cell">Change</th>
      </tr></thead>
      <tbody>
        {d.rows.map((r) => {
          const style = String(r.style)
          const amount = D(String(r.amount))
          const lossLine = ['discounts', 'refunds', 'tax', 'cogs', 'waste', 'shortages', 'expenses'].includes(String(r.key))
          return (
            <tr key={String(r.key)} className={cn('border-b border-border', style !== 'line' && 'font-semibold', style === 'grand' && 'bg-surface-2 text-base')}>
              <td className={cn('px-4 py-2', style === 'line' && 'pl-8 text-muted-foreground')}>{String(r.line)}</td>
              <td className={cn('num px-4 text-right', style === 'grand' && amount.isNegative() && 'text-destructive')}>{lossLine && !amount.isZero() ? `(${fmtMoney(amount.abs(), { symbol: false })})` : fmtMoney(amount, { symbol: false })}</td>
              <td className="num hidden px-4 text-right text-muted-foreground sm:table-cell print:table-cell">{lossLine && !D(String(r.previous)).isZero() ? `(${fmtMoney(D(String(r.previous)).abs(), { symbol: false })})` : fmtMoney(String(r.previous), { symbol: false })}</td>
              <td className="num hidden px-4 text-right text-muted-foreground sm:table-cell print:table-cell">{r.change_pct === null ? '—' : `${D(String(r.change_pct)).gt(0) ? '+' : ''}${fmtPct(String(r.change_pct))}`}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
