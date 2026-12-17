/**
 * Sends stored sales to the server in receipt order, retrying with back-off.
 * The server is idempotent on the sale id, so sending a sale twice never creates two sales.
 */
import { api, ApiError } from '@/lib/api'
import { db, type OutboxRecord } from './db'

export interface SyncState {
  online: boolean
  syncing: boolean
  pending: number
  review: number
  signInNeeded: boolean
  /** Sales stored by another user that wait until they sign in. */
  otherUser: number
  lastError: string
}

type Listener = (s: SyncState) => void

const BACKOFF = [2000, 5000, 15000, 30000, 60000]

class SyncEngine {
  private state: SyncState = { online: navigator.onLine, syncing: false, pending: 0, review: 0, signInNeeded: false, otherUser: 0, lastError: '' }
  private listeners = new Set<Listener>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private running = false
  private failures = 0
  private started = false
  private userId: number | null = null

  start(): void {
    if (this.started) return
    this.started = true
    window.addEventListener('online', () => { this.set({ online: true }); this.kick() })
    window.addEventListener('offline', () => this.set({ online: false }))
    void this.refreshCounts()
    this.kick()
  }

  setUser(id: number | null): void {
    if (id === this.userId) return
    this.userId = id
    void this.refreshCounts()
    if (id !== null) this.kick()
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    fn(this.state)
    return () => this.listeners.delete(fn)
  }

  get snapshot(): SyncState {
    return this.state
  }

  /** Mark the server reachable/unreachable from any request outcome. */
  reportReachable(ok: boolean): void {
    if (ok !== this.state.online) this.set({ online: ok })
    if (ok) this.kick()
  }

  private set(patch: Partial<SyncState>): void {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((fn) => fn(this.state))
  }

  async refreshCounts(): Promise<void> {
    const [pending, review, mine] = await Promise.all([
      db.outbox.where('status').equals('pending').count(),
      db.outbox.where('status').anyOf('review', 'rejected').count(),
      db.outbox.where('status').equals('pending').filter((r) => r.userId === this.userId).count(),
    ])
    this.set({ pending, review, otherUser: pending - mine })
  }

  /** Try to sync now (cancels any back-off wait). */
  kick(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    void this.run()
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.run(), ms)
  }

  private async run(): Promise<void> {
    if (this.running) return
    this.running = true
    this.set({ syncing: true })
    try {
      for (;;) {
        if (this.userId === null) break
        const next = await db.outbox.where('status').equals('pending').filter((r) => r.userId === this.userId).sortBy('createdAt')
        const record = next.sort((a, b) => (a.terminalId - b.terminalId) || (a.sequence - b.sequence))[0]
        if (!record) break
        const ok = await this.send(record)
        await this.refreshCounts()
        if (!ok) return
      }
      this.failures = 0
      this.set({ lastError: '' })
    } finally {
      this.running = false
      this.set({ syncing: false })
    }
  }

  /** Returns false when syncing must pause (offline / signed out). */
  private async send(record: OutboxRecord): Promise<boolean> {
    try {
      const res = await api<{ status?: string; duplicate?: boolean; detail?: string }>('sales/sync/', {
        method: 'POST', body: record.payload, timeoutMs: 15000,
      })
      const review = res.status === 'review'
      await db.outbox.update(record.id, {
        status: review ? 'review' : 'synced', syncedAt: new Date().toISOString(), attempts: record.attempts + 1,
        lastError: review ? (res.detail ?? 'Needs review') : '',
      })
      this.failures = 0
      this.set({ online: true, signInNeeded: false })
      return true
    } catch (err) {
      const e = err as ApiError
      if (e.isNetwork || e.status >= 500 || e.status === 429) {
        this.set({ online: !e.isNetwork, lastError: e.message })
        await db.outbox.update(record.id, { attempts: record.attempts + 1, lastError: e.message })
        this.schedule(BACKOFF[Math.min(this.failures++, BACKOFF.length - 1)]!)
        return false
      }
      if (e.status === 401 || e.status === 403 || e.code === 'wrong_user') {
        this.set({ signInNeeded: true, lastError: e.message, online: true })
        this.schedule(30000)
        return false
      }
      // The server refused the sale and could not even record it for review: keep it locally.
      await db.outbox.update(record.id, { status: 'rejected', attempts: record.attempts + 1, lastError: e.message })
      return true
    }
  }
}

export const sync = new SyncEngine()
