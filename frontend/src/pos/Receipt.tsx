import * as React from 'react'
import { createPortal } from 'react-dom'
import { fmtDateTime, fmtMoney, fmtQty } from '@/lib/format'
import { D } from '@/lib/money'
import { registerPrintHost, type PrintJob, type ShiftReport } from './printer'
import type { PosSettings, ReceiptData } from './types'

const METHOD: Record<string, string> = { cash: 'Cash', card: 'Card', bank: 'Bank transfer', wallet: 'Mobile wallet', credit: 'On account' }

function Row({ left, right, bold }: { left: React.ReactNode; right: React.ReactNode; bold?: boolean }) {
  return (
    <div className={`flex justify-between gap-2 ${bold ? 'font-bold' : ''}`}>
      <span>{left}</span>
      <span className="num whitespace-nowrap">{right}</span>
    </div>
  )
}

const Rule = () => <div className="my-1.5 border-t border-dashed border-black" />

export function ReceiptView({ r, settings }: { r: ReceiptData; settings: PosSettings | null }) {
  const m = (v: string) => fmtMoney(v, { symbol: false })
  return (
    <div className="receipt bg-white p-[3mm] text-[11px] leading-snug text-black" style={{ width: '72mm', fontFamily: 'ui-monospace, Consolas, monospace' }}>
      <div className="text-center">
        {settings?.logo && <img src={settings.logo} alt="" className="mx-auto mb-1 max-h-14" />}
        <div className="text-[14px] font-bold">{settings?.business_name ?? 'CampusMart'}</div>
        <div>{r.outletName}</div>
        {r.outletAddress && <div>{r.outletAddress}</div>}
        {settings?.tax_number && <div>NTN {settings.tax_number}</div>}
        {settings?.receipt_header && <div className="whitespace-pre-line">{settings.receipt_header}</div>}
      </div>
      <Rule />
      {r.refund && <div className="text-center text-[13px] font-bold">REFUND</div>}
      {r.voided && <div className="text-center text-[13px] font-bold">*** VOIDED ***</div>}
      {r.reprint && <div className="text-center font-bold">COPY</div>}
      <Row left={`Receipt ${r.receiptNo}`} right={r.terminalCode} />
      <Row left={fmtDateTime(r.refund?.createdAt ?? r.soldAt)} right={r.cashierName} />
      {r.customerName && <div>Customer: {r.customerName}</div>}
      <Rule />
      {r.refund ? (
        <>
          {r.refund.lines.map((l, i) => <Row key={i} left={`${l.name} × ${fmtQty(l.quantity)}`} right={m(l.amount)} />)}
          <Rule />
          <Row left="REFUNDED" right={fmtMoney(r.refund.total)} bold />
          <Row left="Paid back as" right={METHOD[r.refund.method] ?? r.refund.method} />
          <div>Reason: {r.refund.reason}</div>
        </>
      ) : (
        <>
          {r.lines.map((l, i) => (
            <div key={i}>
              <div>{l.name}</div>
              <Row left={`  ${fmtQty(l.quantity)} × ${m(l.unitPrice)}`} right={m(D(l.quantity).times(l.unitPrice).toDecimalPlaces(2).toString())} />
              {D(l.discount).gt(0) && <Row left="  Discount" right={`-${m(l.discount)}`} />}
            </div>
          ))}
          <Rule />
          {D(r.discountTotal).gt(0) && <><Row left="Subtotal" right={m(r.subtotal)} /><Row left="Discount" right={`-${m(r.discountTotal)}`} /></>}
          <div className="text-[14px]"><Row left="TOTAL" right={fmtMoney(r.total)} bold /></div>
          {D(r.taxTotal).gt(0) && <Row left={`Incl. sales tax ${r.taxRate}%`} right={m(r.taxTotal)} />}
          <Rule />
          {r.payments.map((p, i) => <Row key={i} left={`${METHOD[p.method]}${p.reference ? ` (${p.reference})` : ''}`} right={m(p.amount)} />)}
          {D(r.change).gt(0) && <><Row left="Cash given" right={m(r.cashTendered)} /><Row left="CHANGE" right={m(r.change)} bold /></>}
          {r.note && <div>Note: {r.note}</div>}
        </>
      )}
      <Rule />
      {settings?.receipt_footer && <div className="whitespace-pre-line text-center">{settings.receipt_footer}</div>}
      {r.offline && <div className="mt-1 text-center text-[9px]">Recorded offline</div>}
    </div>
  )
}

function ReportView({ report }: { report: ShiftReport }) {
  return (
    <div className="bg-white p-[3mm] text-[11px] leading-snug text-black" style={{ width: '72mm', fontFamily: 'ui-monospace, Consolas, monospace' }}>
      <div className="text-center text-[13px] font-bold">{report.title}</div>
      <Rule />
      {report.rows.map(([l, v], i) => (l === '---' ? <Rule key={i} /> : <Row key={i} left={l} right={v} />))}
    </div>
  )
}

/** Mount once; renders whatever is being printed into the print-only area. */
export function PrintHost({ settings }: { settings: PosSettings | null }) {
  const [job, setJob] = React.useState<PrintJob | null>(null)
  React.useEffect(() => {
    registerPrintHost(setJob)
    return () => registerPrintHost(null)
  }, [])
  if (!job) return null
  return createPortal(
    <div className="print-area hidden print:block">
      <style>{'@page { size: 80mm auto; margin: 0 }'}</style>
      {job.kind === 'receipt' ? <ReceiptView r={job.data} settings={settings} /> : <ReportView report={job.data} />}
    </div>,
    document.body,
  )
}
