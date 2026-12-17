import { useQuery } from '@tanstack/react-query'
import { Monitor, Store } from 'lucide-react'
import * as React from 'react'
import { Link } from 'react-router'
import { useAuth } from '@/auth/AuthProvider'
import { LogoMark } from '@/components/Logo'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/input'
import { Alert, EmptyState, ErrorState, LoadingRows } from '@/components/ui/states'
import { api, errorMessage } from '@/lib/api'
import { fmtDateTime, fmtMoney } from '@/lib/format'
import { isDecimalInput } from '@/lib/money'
import type { Terminal } from '@/lib/types'
import type { TerminalBinding } from '@/offline/db'
import type { Bootstrap, PosShift } from './types'

function Frame({ children, title, subtitle }: { children: React.ReactNode; title: string; subtitle?: string }) {
  const { me, signOut } = useAuth()
  return (
    <div className="flex h-full flex-col bg-background">
      <header className="flex h-14 items-center justify-between border-b border-border bg-surface px-4">
        <div className="flex items-center gap-2.5"><LogoMark className="size-7" /><span className="font-semibold">Sale screen</span></div>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{me?.name}</span>
          {me?.permissions.back_office && <Button variant="ghost" size="sm" asChild><Link to="/">Back office</Link></Button>}
          <Button variant="ghost" size="sm" onClick={() => void signOut()}>Sign out</Button>
        </div>
      </header>
      <main className="flex flex-1 items-start justify-center overflow-y-auto px-4 py-10">
        <div className="w-full max-w-md">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
          <div className="mt-5">{children}</div>
        </div>
      </main>
    </div>
  )
}

export function TerminalSetup({ onBind }: { onBind: (b: TerminalBinding) => void }) {
  const q = useQuery({ queryKey: ['pos-terminals'], queryFn: () => api<Terminal[]>('pos/terminals/') })
  return (
    <Frame title="Set up this counter" subtitle="Choose which counter this computer is. Receipt numbers start with its code. You only do this once.">
      {q.isPending ? <LoadingRows rows={3} /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data.length ? (
        <EmptyState icon={<Monitor />} title="No counters set up" message="The owner adds counters under Settings → Terminals." />
      ) : (
        <ul className="grid gap-2">
          {q.data.map((t) => (
            <li key={t.id}>
              <button className="flex min-h-14 w-full items-center gap-3 rounded-lg border border-border bg-surface px-4 text-left hover:border-primary hover:bg-primary-soft"
                onClick={() => onBind({ terminalId: t.id, terminalCode: t.code, outletId: t.outlet, outletName: t.outlet_name })}>
                <span className="flex size-10 items-center justify-center rounded-md bg-muted font-mono text-sm font-bold">{t.code}</span>
                <span><span className="block font-medium">{t.name}</span><span className="block text-[13px] text-muted-foreground">{t.outlet_name}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Frame>
  )
}

export function OpenShift({ boot, offline, onOpened, onChangeTerminal }: {
  boot: Bootstrap; offline: boolean; onOpened: (s: PosShift) => void; onChangeTerminal: () => void
}) {
  const [cash, setCash] = React.useState('')
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      onOpened(await api<PosShift>('shifts/open/', { method: 'POST', body: { terminal: boot.terminal.id, opening_cash: cash || '0' } }))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Frame title="Open your shift" subtitle={`${boot.terminal.code} · ${boot.terminal.name} · ${boot.outlet.name}`}>
      {offline ? (
        <Alert tone="warning" title="You are offline">A shift can only be opened while connected. Once a shift is open, cash sales keep working offline.</Alert>
      ) : (
        <form onSubmit={submit} className="grid gap-4 rounded-lg border border-border bg-surface p-5">
          {error && <Alert tone="danger">{error}</Alert>}
          <Field label="Cash in the drawer now (Rs)" htmlFor="oc" hint="Count the float before you start selling.">
            <Input id="oc" autoFocus inputMode="decimal" className="num h-12 text-xl" value={cash} onChange={(e) => isDecimalInput(e.target.value) && setCash(e.target.value)} />
          </Field>
          <Button type="submit" size="lg" loading={busy}>Open shift</Button>
        </form>
      )}
      <button className="mt-4 text-sm text-muted-foreground underline-offset-4 hover:underline" onClick={onChangeTerminal}>This is not {boot.terminal.code}? Change counter</button>
    </Frame>
  )
}

export function ShiftBusy({ shift, onChangeTerminal }: { shift: PosShift; onChangeTerminal: () => void }) {
  return (
    <Frame title="This counter is in use" subtitle={`${shift.user_name} opened a shift here on ${fmtDateTime(shift.opened_at)}.`}>
      <Alert tone="warning" icon={<Store />}>
        <p>{shift.user_name} must sign in and close their shift first (opening float {fmtMoney(shift.opening_cash)}).</p>
        <p className="mt-1">A manager can close it from Back office → Shifts.</p>
      </Alert>
      <button className="mt-4 text-sm text-muted-foreground underline-offset-4 hover:underline" onClick={onChangeTerminal}>Use a different counter</button>
    </Frame>
  )
}
