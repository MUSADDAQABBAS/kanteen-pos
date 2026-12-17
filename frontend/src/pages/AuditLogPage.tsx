import { keepPreviousData, useQuery } from '@tanstack/react-query'
import * as React from 'react'
import { DataTable, type Col } from '@/components/DataTable'
import { FilterBar, PageHeader } from '@/components/layout/PageHeader'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field, Input, Select } from '@/components/ui/input'
import { EmptyState } from '@/components/ui/states'
import { api, type Page } from '@/lib/api'
import { fmtDateTime, titleCase } from '@/lib/format'
import { useDebounced } from '@/lib/hooks'
import type { AuditEntry } from '@/lib/types'

function ValueList({ values }: { values: Record<string, unknown> | null }) {
  if (!values) return <span className="text-muted-foreground">—</span>
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
      {Object.entries(values).map(([k, v]) => (
        <React.Fragment key={k}>
          <dt className="text-muted-foreground">{titleCase(k)}</dt>
          <dd className="num break-all">{v === null || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd>
        </React.Fragment>
      ))}
    </dl>
  )
}

export function AuditLogPage() {
  const [search, setSearch] = React.useState('')
  const [action, setAction] = React.useState('')
  const [from, setFrom] = React.useState('')
  const [to, setTo] = React.useState('')
  const [page, setPage] = React.useState(1)
  const [open, setOpen] = React.useState<AuditEntry | null>(null)
  const q = useDebounced(search)
  React.useEffect(() => setPage(1), [q, action, from, to])
  const actions = useQuery({ queryKey: ['audit-actions'], queryFn: () => api<string[]>('audit-log/actions/') })
  const list = useQuery({
    queryKey: ['audit', q, action, from, to, page],
    queryFn: () => api<Page<AuditEntry>>('audit-log/', {
      query: { search: q, action, page, created_at__gte: from ? `${from}T00:00:00+05:00` : '', created_at__lt: to ? `${to}T23:59:59.999+05:00` : '' },
    }),
    placeholderData: keepPreviousData,
  })
  const cols: Col<AuditEntry>[] = [
    { id: 'when', header: 'When', cell: (e) => <span className="num whitespace-nowrap">{fmtDateTime(e.created_at)}</span> },
    { id: 'who', header: 'Who', cell: (e) => e.username || 'System' },
    { id: 'action', header: 'Action', cell: (e) => <span className="font-medium">{titleCase(e.action)}</span> },
    { id: 'what', header: 'Item', cell: (e) => <span className="line-clamp-1">{e.entity_label || e.entity_type}</span>, hideBelow: 'md' },
    { id: 'outlet', header: 'Outlet', cell: (e) => e.outlet_name ?? '—', hideBelow: 'lg' },
  ]
  return (
    <>
      <PageHeader title="Audit log" description="Who did what and when, with old and new values." />
      <FilterBar>
        <Field label="Search" htmlFor="as" className="w-56"><Input id="as" placeholder="User, item or action" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
        <Field label="Action" htmlFor="aa" className="w-52">
          <Select id="aa" value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="">All actions</option>
            {actions.data?.map((a) => <option key={a} value={a}>{titleCase(a)}</option>)}
          </Select>
        </Field>
        <Field label="From" htmlFor="af"><Input id="af" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To" htmlFor="at"><Input id="at" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </FilterBar>
      <Card>
        <DataTable columns={cols} data={list.data?.results} rowKey={(e) => e.id} loading={list.isPending} error={list.error} onRetry={() => list.refetch()}
          onRowClick={setOpen} page={page} total={list.data?.count} onPageChange={setPage} dense
          empty={<EmptyState title="No matching entries" message="Try a wider date range or clear the filters." />} />
      </Card>
      {open && (
        <Dialog open onOpenChange={(o) => !o && setOpen(null)}>
          <DialogContent size="lg" title={titleCase(open.action)} description={`${open.username || 'System'} · ${fmtDateTime(open.created_at)}${open.ip_address ? ` · ${open.ip_address}` : ''}`}>
            <p className="mb-3 text-sm"><span className="text-muted-foreground">Item:</span> {open.entity_label || '—'} {open.entity_type && <span className="text-muted-foreground">({open.entity_type} {open.entity_id})</span>}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-md border border-border p-3"><p className="mb-2 text-[12px] font-semibold uppercase text-muted-foreground">Before</p><ValueList values={open.old_values} /></div>
              <div className="rounded-md border border-border p-3"><p className="mb-2 text-[12px] font-semibold uppercase text-muted-foreground">After</p><ValueList values={open.new_values} /></div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
