import Dexie, { type EntityTable } from 'dexie'
import type { Bootstrap, CartLine, CustomerRef, PosCategory, PosProduct, ReceiptData } from '@/pos/types'

export interface KV {
  key: string
  value: unknown
}

export interface HeldCartRecord {
  id: string
  terminalId: number
  label: string
  createdAt: string
  lines: CartLine[]
  cartDiscount: string
  customer: CustomerRef | null
  note: string
  /** Not yet copied to the server. */
  dirty: boolean
  deleted?: boolean
}

export type OutboxStatus = 'pending' | 'synced' | 'review' | 'rejected'

export interface OutboxRecord {
  id: string
  userId: number
  terminalId: number
  shiftId: string
  sequence: number
  status: OutboxStatus
  payload: Record<string, unknown>
  receipt: ReceiptData
  attempts: number
  lastError: string
  createdAt: string
  syncedAt: string | null
}

class PosDB extends Dexie {
  kv!: EntityTable<KV, 'key'>
  products!: EntityTable<PosProduct, 'id'>
  categories!: EntityTable<PosCategory, 'id'>
  holds!: EntityTable<HeldCartRecord, 'id'>
  outbox!: EntityTable<OutboxRecord, 'id'>

  constructor() {
    super('campusmart-pos')
    this.version(1).stores({
      kv: 'key',
      products: 'id, *barcodes, category, name',
      categories: 'id',
      holds: 'id, terminalId',
      outbox: 'id, status, [terminalId+sequence], shiftId, createdAt',
    })
  }
}

export const db = new PosDB()

export async function getKV<T>(key: string): Promise<T | undefined> {
  return (await db.kv.get(key))?.value as T | undefined
}

export async function setKV(key: string, value: unknown): Promise<void> {
  await db.kv.put({ key, value })
}

export interface TerminalBinding {
  terminalId: number
  terminalCode: string
  outletId: number
  outletName: string
}

export const bindingKey = 'terminal'
export const bootstrapKey = (terminalId: number) => `bootstrap:${terminalId}`
export const seqKey = (terminalId: number) => `seq:${terminalId}`
export const catalogueVersionKey = 'catalogue-version'

export type { Bootstrap }

/**
 * Next receipt sequence for this terminal and save the sale in one IndexedDB transaction, so a
 * sale is never shown as done without being stored, and two sales never share a number.
 */
export async function allocateAndStore(
  terminalId: number,
  serverLastSequence: number,
  build: (sequence: number) => OutboxRecord,
): Promise<OutboxRecord> {
  return db.transaction('rw', db.kv, db.outbox, async () => {
    const local = ((await db.kv.get(seqKey(terminalId)))?.value as number | undefined) ?? 0
    const sequence = Math.max(local, serverLastSequence) + 1
    const record = build(sequence)
    await db.kv.put({ key: seqKey(terminalId), value: sequence })
    await db.outbox.add(record)
    return record
  })
}

export async function lastLocalSequence(terminalId: number): Promise<number> {
  return ((await getKV<number>(seqKey(terminalId))) ?? 0)
}
