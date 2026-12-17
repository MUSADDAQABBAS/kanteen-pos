/**
 * All printing goes through this interface. The browser implementation prints an 80 mm receipt
 * through the print dialog (silent with Chrome's --kiosk-printing, see DEPLOYMENT.md). A direct
 * ESC/POS printer and cash drawer can be added later by implementing the same interface.
 */
import type { ReceiptData } from './types'

export interface ShiftReport {
  title: string
  rows: [string, string][]
}

export interface Printer {
  readonly name: string
  printReceipt(receipt: ReceiptData): Promise<void>
  printReport(report: ShiftReport): Promise<void>
  /** Opens the cash drawer if the hardware supports it. */
  openDrawer(): Promise<boolean>
}

type Job = { kind: 'receipt'; data: ReceiptData } | { kind: 'report'; data: ShiftReport }
type Renderer = (job: Job | null) => void

let renderer: Renderer | null = null

/** The <PrintHost/> component registers itself here. */
export function registerPrintHost(fn: Renderer | null): void {
  renderer = fn
}

async function printJob(job: Job): Promise<void> {
  if (!renderer) throw new Error('Printing is not ready.')
  renderer(job)
  // Let React paint the print area, then open the print dialog.
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  window.print()
  renderer(null)
}

export const browserPrinter: Printer = {
  name: 'Browser (80 mm)',
  printReceipt: (data) => printJob({ kind: 'receipt', data }),
  printReport: (data) => printJob({ kind: 'report', data }),
  // A drawer connected to the receipt printer opens on print when the driver is set to do so.
  openDrawer: async () => false,
}

export const printer: Printer = browserPrinter
export type { Job as PrintJob }
