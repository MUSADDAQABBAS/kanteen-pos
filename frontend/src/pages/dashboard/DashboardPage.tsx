import { useQuery } from '@tanstack/react-query'
import { ArrowDownRight, ArrowUpRight, Table2, BarChart3 } from 'lucide-react'
import * as React from 'react'
import { Link } from 'react-router'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useMe } from '@/auth/AuthProvider'
import { PageHeader } from '@/components/layout/PageHeader'
import { OutletSelect } from '@/components/OutletSelect'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/misc'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { api } from '@/lib/api'
import { fmtDate, fmtMoney, fmtPct, fmtQty, fmtTime, todayISO } from '@/lib/format'
import { useLiveUpdates } from '@/lib/live'
import { D } from '@/lib/money'
import { cn } from '@/lib/utils'

interface Dashboard {
  date: string; sales_total: string; net_sales: string; sales_count: number; average_sale: string; last_week_total: string
  refunds_total: string; gross_profit?: string; gross_margin?: string | null
  by_hour: { hour: number; today: string; last_week: string }[]
  by_outlet: { id: number; name: string; count: number; total: string }[]
  top_items: { name: string; quantity: string; total: string }[]
  payments: { method: string; label: string; total: string }[]
  low_stock_count: number; low_stock: { product: string; outlet: string; quantity: string; reorder_level: string }[]
  open_shifts: { id: string; terminal: string; outlet: string; user: string; opened_at: string }[]
  recent_sales: { id: string; receipt_no: string; outlet: string; cashier: string; sold_at: string; total: string; status: string }[]
}

const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'am' : 'pm'}`
const num = (s: string) => D(s).toNumber() // chart geometry only, never arithmetic on money

function Kpi({ label, value, sub, trend }: { label: string; value: string; sub?: React.ReactNode; trend?: number | null }) {
  return (
    <Card className="p-4">
      <p className="text-[13px] font-medium text-muted-foreground">{label}</p>
      <p className="num mt-1 text-2xl font-semibold tracking-tight sm:text-[28px]">{value}</p>
      {(sub || trend !== undefined) && (
        <p className="mt-1 flex items-center gap-1 text-[12px] text-muted-foreground">
          {trend !== undefined && trend !== null && (
            <span className={cn('inline-flex items-center gap-0.5 font-medium', trend >= 0 ? 'text-primary' : 'text-destructive')}>
              {trend >= 0 ? <ArrowUpRight className="size-3.5" aria-hidden /> : <ArrowDownRight className="size-3.5" aria-hidden />}
              {trend >= 0 ? 'Up' : 'Down'} {fmtPct(Math.abs(trend).toString(), 0)}
            </span>
          )}
          {sub}
        </p>
      )}
    </Card>
  )
}

function ChartTooltip({ active, payload, label }: { active?: boolean; payload?: { name: string; value: number; color: string }[]; label?: string | number }) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-md border border-border bg-surface px-3 py-2 text-[13px] shadow-sm">
      <p className="mb-1 font-medium">{typeof label === 'number' ? hourLabel(label) : label}</p>
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-2"><span className="size-2.5 rounded-sm" style={{ background: p.color }} aria-hidden /><span className="text-muted-foreground">{p.name}</span><span className="num ml-auto font-medium">{fmtMoney(String(p.value))}</span></p>
      ))}
    </div>
  )
}

const axisTick = { fill: 'var(--muted-foreground)', fontSize: 12 }

function HourChart({ d }: { d: Dashboard }) {
  const [table, setTable] = React.useState(false)
  const rows = d.by_hour.map((h) => ({ hour: h.hour, Today: num(h.today), 'Same day last week': num(h.last_week) }))
  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle>Sales by hour</CardTitle>
        <div className="flex items-center gap-3">
          <span className="hidden items-center gap-3 text-[12px] text-muted-foreground sm:flex">
            <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-chart-1" aria-hidden />Today</span>
            <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-chart-context" aria-hidden />Same day last week</span>
          </span>
          <Button size="sm" variant="ghost" onClick={() => setTable(!table)} aria-pressed={table}>{table ? <><BarChart3 /> Chart</> : <><Table2 /> Table</>}</Button>
        </div>
      </CardHeader>
      <CardBody>
        {table ? (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-[12px] uppercase text-muted-foreground"><th className="py-1">Hour</th><th className="text-right">Today</th><th className="text-right">Same day last week</th></tr></thead>
            <tbody>{d.by_hour.map((h) => <tr key={h.hour} className="border-t border-border"><td className="py-1">{hourLabel(h.hour)}</td><td className="num text-right">{fmtMoney(h.today)}</td><td className="num text-right">{fmtMoney(h.last_week)}</td></tr>)}</tbody>
          </table>
        ) : (
          <div className="h-64" role="img" aria-label="Bar chart of sales per hour today compared with the same day last week. Use the Table button for the numbers.">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} barGap={2} barCategoryGap="22%" margin={{ top: 4, right: 4, left: -8, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis dataKey="hour" tickFormatter={hourLabel} tick={axisTick} tickLine={false} axisLine={{ stroke: 'var(--border-strong)' }} />
                <YAxis tick={axisTick} tickLine={false} axisLine={false} width={56} tickFormatter={(v: number) => (v >= 1000 ? `${v / 1000}k` : String(v))} />
                <Tooltip content={<ChartTooltip />} cursor={{ fill: 'var(--muted)' }} />
                <Bar dataKey="Same day last week" fill="var(--chart-context)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="Today" fill="var(--chart-1)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardBody>
    </Card>
  )
}

function HBars({ title, rows, empty }: { title: string; rows: { name: string; value: string; note?: string }[]; empty: string }) {
  const max = rows.reduce((m, r) => (D(r.value).gt(m) ? D(r.value) : m), D(0))
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardBody className="space-y-3">
        {max.isZero() ? <p className="text-sm text-muted-foreground">{empty}</p> : rows.map((r) => (
          <div key={r.name}>
            <div className="mb-1 flex items-baseline justify-between gap-2 text-sm"><span className="truncate">{r.name}{r.note && <span className="text-muted-foreground"> · {r.note}</span>}</span><span className="num font-medium">{fmtMoney(r.value)}</span></div>
            <div className="h-2 rounded-full bg-muted" aria-hidden><div className="h-2 rounded-full bg-chart-1" style={{ width: `${max.isZero() ? 0 : D(r.value).div(max).times(100).toDecimalPlaces(1).toNumber()}%` }} /></div>
          </div>
        ))}
      </CardBody>
    </Card>
  )
}

export function DashboardPage() {
  const me = useMe()
  const [outlet, setOutlet] = React.useState(0)
  const [date, setDate] = React.useState(todayISO())
  const isToday = date === todayISO()
  const q = useQuery({
    queryKey: ['dashboard', outlet, date],
    queryFn: () => api<Dashboard>('dashboard/', { query: { outlet: outlet || '', date_from: date } }),
    refetchInterval: 60_000,
  })
  const live = useLiveUpdates([['dashboard']])
  const d = q.data
  const trend = d && D(d.last_week_total).gt(0) ? D(d.sales_total).minus(d.last_week_total).div(d.last_week_total).times(100).toNumber() : null
  return (
    <>
      <PageHeader title={isToday ? 'Today' : fmtDate(date)} description={isToday ? 'Live figures for your outlets. Updates as sales happen.' : 'Figures for this day.'}
        actions={<>
          <span className={cn('flex items-center gap-1.5 text-[13px]', live === 'live' ? 'text-primary' : 'text-muted-foreground')} role="status">
            <span className={cn('size-2 rounded-full', live === 'live' ? 'bg-primary' : 'bg-border-strong')} aria-hidden />
            {live === 'live' ? 'Live' : live === 'connecting' ? 'Connecting…' : 'Not live, refreshes every minute'}
          </span>
          <input type="date" aria-label="Day" className="h-9 rounded-md border border-input bg-surface px-2 text-sm" value={date} max={todayISO()} onChange={(e) => e.target.value && setDate(e.target.value)} />
          {me.outlets.length > 1 && <OutletSelect value={outlet} onChange={setOutlet} outlets={me.outlets} allowAll label="Outlet" className="w-48" />}
        </>} />
      {q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !d ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-28" />)}<Skeleton className="h-72 sm:col-span-2 lg:col-span-4" /></div>
      ) : (
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Sales" value={fmtMoney(d.sales_total, { dp: 0 })} trend={trend} sub={<span>vs {fmtMoney(d.last_week_total, { dp: 0 })} same day last week</span>} />
            {d.gross_profit !== undefined
              ? <Kpi label="Gross profit" value={fmtMoney(d.gross_profit, { dp: 0 })} sub={d.gross_margin ? `${d.gross_margin}% margin on net sales` : 'No sales yet'} />
              : <Kpi label="Net sales (ex tax)" value={fmtMoney(d.net_sales, { dp: 0 })} sub={`Refunds ${fmtMoney(d.refunds_total)}`} />}
            <Kpi label="Number of sales" value={String(d.sales_count)} sub={`Refunds ${fmtMoney(d.refunds_total, { dp: 0 })}`} />
            <Kpi label="Average sale" value={fmtMoney(d.average_sale)} />
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <HourChart d={d} />
            <HBars title="Payment methods" empty="No payments yet." rows={d.payments.filter((p) => D(p.total).gt(0)).map((p) => ({ name: p.label, value: p.total }))} />
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            {me.outlets.length > 1 && !outlet ? (
              <HBars title="Outlets" empty="No sales yet." rows={d.by_outlet.map((o) => ({ name: o.name, value: o.total, note: `${o.count} sales` }))} />
            ) : (
              <Card>
                <CardHeader><CardTitle>Open shifts</CardTitle></CardHeader>
                <CardBody className="space-y-2 text-sm">{d.open_shifts.length === 0 ? <p className="text-muted-foreground">No counter is open.</p> : d.open_shifts.map((s) => <p key={s.id} className="flex justify-between"><span><span className="font-mono">{s.terminal}</span> · {s.user}</span><span className="text-muted-foreground">since {fmtTime(s.opened_at)}</span></p>)}</CardBody>
              </Card>
            )}
            <Card>
              <CardHeader><CardTitle>Top items</CardTitle><Link to="/reports?r=sales_by_product" className="text-[13px] text-primary hover:underline">Report</Link></CardHeader>
              <CardBody className="p-0">
                {d.top_items.length === 0 ? <EmptyState title="No sales yet" className="py-8" /> : (
                  <table className="w-full text-sm"><tbody>{d.top_items.map((t) => (
                    <tr key={t.name} className="border-b border-border last:border-0"><td className="px-4 py-2">{t.name}</td><td className="num px-2 text-right text-muted-foreground">{fmtQty(t.quantity)}</td><td className="num px-4 text-right font-medium">{fmtMoney(t.total, { symbol: false })}</td></tr>
                  ))}</tbody></table>
                )}
              </CardBody>
            </Card>
            <Card>
              <CardHeader><CardTitle>Low stock</CardTitle>{d.low_stock_count > 0 && <Badge tone="warning">{d.low_stock_count} items</Badge>}</CardHeader>
              <CardBody className="p-0">
                {d.low_stock.length === 0 ? <p className="px-4 py-6 text-sm text-muted-foreground">Everything is above its reorder level.</p> : (
                  <table className="w-full text-sm"><tbody>{d.low_stock.map((l) => (
                    <tr key={`${l.product}-${l.outlet}`} className="border-b border-border last:border-0"><td className="px-4 py-2">{l.product}<span className="block text-[12px] text-muted-foreground">{l.outlet}</span></td>
                      <td className={cn('num px-4 text-right font-medium', D(l.quantity).lte(0) && 'text-destructive')}>{fmtQty(l.quantity)}<span className="block text-[12px] font-normal text-muted-foreground">reorder at {fmtQty(l.reorder_level)}</span></td></tr>
                  ))}</tbody></table>
                )}
                {d.low_stock_count > 0 && <Link to="/stock?tab=levels" className="block border-t border-border px-4 py-2 text-[13px] text-primary hover:underline">See all stock</Link>}
              </CardBody>
            </Card>
          </div>
          <Card>
            <CardHeader><CardTitle>Recent sales</CardTitle><Link to="/sales" className="text-[13px] text-primary hover:underline">All sales</Link></CardHeader>
            <CardBody className="p-0">
              {d.recent_sales.length === 0 ? <EmptyState title="No sales yet today" className="py-8" /> : (
                <table className="w-full text-sm"><tbody>{d.recent_sales.map((s) => (
                  <tr key={s.id} className="border-b border-border last:border-0">
                    <td className="num px-4 py-2 text-muted-foreground">{fmtTime(s.sold_at)}</td><td className="font-mono text-[13px]">{s.receipt_no}</td>
                    <td className="hidden sm:table-cell">{s.outlet}</td><td className="hidden md:table-cell">{s.cashier}</td>
                    <td className="px-4 text-right">{s.status === 'voided' && <Badge tone="danger" className="mr-2">Voided</Badge>}<span className={cn('num font-medium', s.status === 'voided' && 'text-muted-foreground line-through')}>{fmtMoney(s.total)}</span></td>
                  </tr>
                ))}</tbody></table>
              )}
            </CardBody>
          </Card>
          {me.outlets.length > 1 && !outlet && d.open_shifts.length > 0 && (
            <Card>
              <CardHeader><CardTitle>Open shifts</CardTitle></CardHeader>
              <CardBody className="grid gap-2 text-sm sm:grid-cols-3">{d.open_shifts.map((s) => <p key={s.id}><span className="font-mono">{s.terminal}</span> · {s.outlet} · {s.user} <span className="text-muted-foreground">since {fmtTime(s.opened_at)}</span></p>)}</CardBody>
            </Card>
          )}
        </div>
      )}
    </>
  )
}

