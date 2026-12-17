import { CheckCircle2, CloudOff, LayoutGrid, Menu, Printer, RefreshCw, Wifi } from 'lucide-react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as React from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { useAuth, useMe } from '@/auth/AuthProvider'
import { LogoMark } from '@/components/Logo'
import { Button, Kbd } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Alert } from '@/components/ui/states'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/misc'
import { fmtMoney, fmtTime } from '@/lib/format'
import { D, money } from '@/lib/money'
import { useScanner } from '@/lib/useScanner'
import { cn } from '@/lib/utils'
import { db, type HeldCartRecord } from '@/offline/db'
import { approvalReady, ApprovalFields, type ApprovalValue } from './Approval'
import { cartReducer, emptyCart, type CartState } from './cart'
import { CartPanel } from './CartPanel'
import { checkout, CheckoutError } from './checkout'
import { CloseShiftDialog } from './CloseShift'
import { useSyncState, type Catalogue } from './data'
import { CashDialog, ConfirmDialog, CustomerDialog, DiscountDialog, HoldsDialog, NoteDialog, pushHolds } from './dialogs'
import { PaymentDialog } from './PaymentDialog'
import { printer } from './printer'
import { ProductPanel } from './ProductPanel'
import { SalesDialog } from './SalesDialog'
import { sounds } from './sounds'
import { computeTotals, TotalsError } from './totals'
import type { Bootstrap, PaymentLine, PosProduct, ReceiptData } from './types'

type Modal = 'pay' | 'discount' | 'customer' | 'holds' | 'note' | 'cash' | 'sales' | 'close' | 'clear' | 'approval' | null

function Clock() {
  const [now, setNow] = React.useState(new Date())
  React.useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15000)
    return () => clearInterval(t)
  }, [])
  return <span className="num">{fmtTime(now)}</span>
}

function Status() {
  const s = useSyncState()
  if (!s.online) {
    return (
      <span className="flex items-center gap-1.5 rounded-md bg-warning-soft px-2 py-1 text-[13px] font-medium text-warning-soft-foreground" role="status">
        <CloudOff className="size-4" /> Offline{s.pending ? ` · ${s.pending} to sync` : ' · cash sales only'}
      </span>
    )
  }
  if (s.signInNeeded) return <span className="rounded-md bg-warning-soft px-2 py-1 text-[13px] font-medium text-warning-soft-foreground" role="status">Sign in again to sync</span>
  if (s.pending) {
    return (
      <span className="flex items-center gap-1.5 rounded-md bg-warning-soft px-2 py-1 text-[13px] font-medium text-warning-soft-foreground" role="status">
        <RefreshCw className={cn('size-4', s.syncing && 'animate-spin')} /> {s.pending} waiting to sync
      </span>
    )
  }
  return (
    <span className="flex items-center gap-1.5 text-[13px] text-muted-foreground" role="status">
      <Wifi className="size-4 text-primary" /> Online{s.otherUser ? <span className="ml-1">· {s.otherUser} waiting for another cashier</span> : null}{s.review ? <span className="ml-1 rounded bg-destructive-soft px-1.5 text-destructive-soft-foreground">{s.review} need review</span> : null}
    </span>
  )
}

export function SaleScreen({ boot, catalogue, onRefreshCatalogue, onShiftClosed }: {
  boot: Bootstrap; catalogue: Catalogue | null; onRefreshCatalogue: () => Promise<void>; onShiftClosed: () => void
}) {
  const me = useMe()
  const { signOut } = useAuth()
  const sync = useSyncState()
  const [cart, dispatch] = React.useReducer(cartReducer, emptyCart)
  const [modal, setModal] = React.useState<Modal>(null)
  const [done, setDone] = React.useState<ReceiptData | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [payError, setPayError] = React.useState('')
  const [approval, setApproval] = React.useState<ApprovalValue | null>(null)
  const [autoPrint, setAutoPrint] = React.useState(localStorage.getItem('cm-autoprint') !== 'off')
  const [sound, setSound] = React.useState(sounds.enabled)
  const searchRef = React.useRef<HTMLInputElement>(null)
  const heldCount = useLiveQuery(() => db.holds.where('terminalId').equals(boot.terminal.id).filter((h) => !h.deleted).count(), [boot.terminal.id]) ?? 0
  const settings = boot.settings

  const totals = React.useMemo(() => {
    if (!cart.lines.length) return null
    try {
      return computeTotals(cart.lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, discount: l.discount })), cart.cartDiscount, settings.tax_rate)
    } catch (err) {
      if (err instanceof TotalsError) return computeTotals(cart.lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice })), 0, settings.tax_rate)
      throw err
    }
  }, [cart.lines, cart.cartDiscount, settings.tax_rate])
  const limit = me.role === 'owner' ? null : me.role === 'manager' ? settings.manager_discount_limit_pct : settings.cashier_discount_limit_pct
  const overLimit = !!totals && limit !== null && totals.discountTotal.gt(0) && totals.discountPct.gt(D(limit))

  const add = React.useCallback((p: PosProduct) => {
    setDone(null)
    dispatch({ type: 'add', product: p })
    sounds.ok()
  }, [])

  useScanner((code) => {
    if (modal && modal !== 'pay') return
    const p = catalogue?.byBarcode.get(code)
    if (!p) {
      sounds.error()
      toast.error(`Unknown barcode ${code}`, { description: 'Not in the product list. Check the item or ask a manager to add it.', duration: 5000 })
      return
    }
    if (modal === 'pay') return
    add(p)
  }, { maxInterval: settings.scanner_max_interval_ms, minLength: settings.scanner_min_length, enabled: modal === null || modal === 'pay' })

  const hold = React.useCallback(async () => {
    if (!cart.lines.length) return
    const record: HeldCartRecord = {
      id: cart.holdId ?? crypto.randomUUID(), terminalId: boot.terminal.id, label: cart.customer?.name ?? '', createdAt: new Date().toISOString(),
      lines: cart.lines, cartDiscount: cart.cartDiscount, customer: cart.customer, note: cart.note, dirty: true,
    }
    await db.holds.put(record)
    dispatch({ type: 'clear' })
    toast.success('Cart held. Press F6 to bring it back.')
    void pushHolds()
  }, [cart, boot.terminal.id])

  const resume = async (h: HeldCartRecord) => {
    if (cart.lines.length) await hold()
    const state: CartState = { lines: h.lines, selected: h.lines.at(-1)?.key ?? null, cartDiscount: h.cartDiscount, customer: h.customer, note: h.note, holdId: h.id }
    dispatch({ type: 'load', state })
    setModal(null)
  }

  const openPay = () => {
    if (!cart.lines.length) return
    setPayError('')
    if (overLimit && !approval) return setModal('approval')
    setModal('pay')
  }

  const complete = async (payments: PaymentLine[], cashTendered: string) => {
    setBusy(true)
    setPayError('')
    try {
      const receipt = await checkout({ boot, cart, payments, cashTendered, cashierName: me.name, cashierId: me.id, catalogueVersion: catalogue?.version ?? null, approval: overLimit ? approval : null })
      if (cart.holdId) {
        await db.holds.update(cart.holdId, { deleted: true, dirty: true })
        void pushHolds()
      }
      sounds.done()
      setDone(receipt)
      dispatch({ type: 'clear' })
      setApproval(null)
      setModal(null)
      if (autoPrint) void printer.printReceipt(receipt).catch(() => toast.error('The receipt could not print. Use Reprint.'))
    } catch (err) {
      sounds.error()
      setPayError(err instanceof CheckoutError || err instanceof Error ? err.message : 'The sale could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  // Keyboard shortcuts (F5, F11 and F12 are left to the browser).
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modal) return
      const inInput = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
      const keys: Record<string, () => void> = {
        F2: openPay,
        F3: () => searchRef.current?.focus(),
        F4: () => void hold(),
        F6: () => setModal('holds'),
        F7: () => cart.lines.length && setModal('discount'),
        F8: () => setModal('customer'),
        F9: () => cart.lines.length && setModal('clear'),
      }
      if (!inInput) {
        keys.Delete = () => cart.selected && dispatch({ type: 'remove', key: cart.selected })
        keys['+'] = () => cart.selected && dispatch({ type: 'inc', key: cart.selected, by: 1 })
        keys['-'] = () => cart.selected && dispatch({ type: 'inc', key: cart.selected, by: -1 })
        keys.ArrowUp = () => dispatch({ type: 'moveSelection', by: -1 })
        keys.ArrowDown = () => dispatch({ type: 'moveSelection', by: 1 })
        keys.Enter = () => { if (done) setDone(null) }
      }
      const fn = keys[e.key]
      if (fn) {
        e.preventDefault()
        fn()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const selectedLine = cart.lines.find((l) => l.key === cart.selected) ?? null

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-surface px-3 text-sm">
        <LogoMark className="size-6" />
        <span className="font-semibold">{boot.outlet.name}</span>
        <span className="rounded bg-muted px-1.5 font-mono text-[12px]">{boot.terminal.code}</span>
        <span className="hidden text-muted-foreground md:inline">{me.name} · shift from {fmtTime(boot.shift!.opened_at)}</span>
        <span className="flex-1" />
        <Status />
        <span className="text-muted-foreground"><Clock /></span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="secondary" className="h-9"><Menu /> Menu</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuItem onSelect={() => setModal('sales')}>Sales, reprint and refunds</DropdownMenuItem>
            <DropdownMenuItem disabled={!sync.online} onSelect={() => setModal('cash')}>Cash in / out</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void onRefreshCatalogue().then(() => toast.success('Prices updated'))} disabled={!sync.online}>Refresh prices</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>This counter</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => { const v = !autoPrint; setAutoPrint(v); localStorage.setItem('cm-autoprint', v ? 'on' : 'off') }}>Print receipt automatically: {autoPrint ? 'on' : 'off'}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => { sounds.setEnabled(!sound); setSound(!sound) }}>Sounds: {sound ? 'on' : 'off'}</DropdownMenuItem>
            <DropdownMenuSeparator />
            {me.permissions.back_office && <DropdownMenuItem asChild><Link to="/"><LayoutGrid /> Back office</Link></DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => setModal('close')}>Close shift</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void signOut()}>Sign out (shift stays open)</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <div className="flex min-h-0 flex-1">
        <ProductPanel catalogue={catalogue} onAdd={add} searchRef={searchRef} />
        {done ? (
          <aside className="flex w-[40%] min-w-[360px] max-w-[560px] flex-col items-center justify-center gap-4 border-l border-border bg-surface p-6 text-center" aria-live="polite">
            <CheckCircle2 className="size-12 text-primary" aria-hidden />
            <div>
              <p className="text-lg font-semibold">Sale complete</p>
              <p className="font-mono text-sm text-muted-foreground">{done.receiptNo}{done.offline ? ' · saved offline' : ''}</p>
            </div>
            <div className="w-full rounded-lg border-2 border-primary bg-primary-soft p-5">
              <p className="text-sm font-medium text-primary-soft-foreground">Change due</p>
              <p className="num text-[56px] font-bold leading-tight text-primary-soft-foreground" data-testid="done-change">{fmtMoney(done.change)}</p>
              <p className="num text-sm text-primary-soft-foreground">Total {fmtMoney(done.total)} · paid {fmtMoney(money(D(done.total).plus(done.change)))}</p>
            </div>
            <div className="flex w-full gap-2">
              <Button variant="secondary" size="lg" className="h-14 flex-1" onClick={() => void printer.printReceipt({ ...done, reprint: true })}><Printer /> Reprint</Button>
              <Button size="lg" className="h-14 flex-1" onClick={() => setDone(null)} autoFocus>New sale <Kbd className="border-primary-foreground/40">Enter</Kbd></Button>
            </div>
            <p className="text-[13px] text-muted-foreground">Scan the next item to start a new sale.</p>
          </aside>
        ) : (
          <CartPanel cart={cart} dispatch={dispatch} totals={totals} heldCount={heldCount} onPay={openPay} onHold={() => void hold()} onHolds={() => setModal('holds')}
            onDiscount={() => setModal('discount')} onCustomer={() => setModal('customer')} onClear={() => setModal('clear')} onNote={() => setModal('note')} />
        )}
      </div>

      {modal === 'pay' && totals && (
        <PaymentDialog total={totals.total.toString()} quickCash={settings.quick_cash_amounts} customer={cart.customer} online={sync.online}
          busy={busy} error={payError} onComplete={(p, t) => void complete(p, t)} onClose={() => setModal(null)} />
      )}
      {modal === 'approval' && totals && limit && (
        <Dialog open onOpenChange={(o) => !o && setModal(null)}>
          <DialogContent size="sm" title="Discount needs approval" description={`The discount is ${totals.discountPct.toDecimalPlaces(1).toString()}% (${fmtMoney(totals.discountTotal)}). You can give up to ${limit}%.`}
            footer={<Button disabled={!approval || !approvalReady(approval)} onClick={() => setModal('pay')}>Continue to payment</Button>}>
            {!sync.online && <Alert tone="warning" className="mb-3">Approval needs the connection. Lower the discount to sell offline.</Alert>}
            <ApprovalFields outletId={boot.outlet.id} value={approval ?? { username: '', pin: '' }} onChange={setApproval} />
            <p className="mt-2 text-[12px] text-muted-foreground">The PIN is checked by the server when the sale is completed.</p>
          </DialogContent>
        </Dialog>
      )}
      {modal === 'discount' && totals && (
        <DiscountDialog subtotal={totals.subtotal.toString()} line={selectedLine} current={{ cart: cart.cartDiscount, line: selectedLine?.discount ?? '0' }}
          limitPct={limit} isOwner={me.role === 'owner'} onClose={() => setModal(null)}
          onApply={(v) => {
            dispatch({ type: 'cartDiscount', amount: v.cart })
            if (selectedLine) dispatch({ type: 'lineDiscount', key: selectedLine.key, discount: v.line })
            setApproval(null)
            setModal(null)
          }} />
      )}
      {modal === 'customer' && <CustomerDialog online={sync.online} onClose={() => setModal(null)} onPick={(c) => { dispatch({ type: 'customer', customer: c }); setModal(null) }} />}
      {modal === 'holds' && <HoldsDialog terminalId={boot.terminal.id} onResume={(h) => void resume(h)} onClose={() => setModal(null)} />}
      {modal === 'note' && <NoteDialog note={cart.note} onClose={() => setModal(null)} onSave={(n) => { dispatch({ type: 'note', note: n }); setModal(null) }} />}
      {modal === 'cash' && <CashDialog shiftId={boot.shift!.id} onClose={() => setModal(null)} />}
      {modal === 'sales' && <SalesDialog boot={boot} online={sync.online} onClose={() => setModal(null)} />}
      {modal === 'close' && <CloseShiftDialog boot={boot} online={sync.online} onClose={() => setModal(null)} onClosed={onShiftClosed} />}
      {modal === 'clear' && (
        <ConfirmDialog title="Clear the cart?" message={`Remove all ${cart.lines.length} item(s) from this sale. Nothing has been charged.`} confirm="Clear cart"
          onClose={() => setModal(null)} onConfirm={() => { dispatch({ type: 'clear' }); setApproval(null); setModal(null) }} />
      )}
    </div>
  )
}

