import * as React from 'react'
import { api, ApiError } from '@/lib/api'
import { bindingKey, bootstrapKey, catalogueVersionKey, db, getKV, setKV, type TerminalBinding } from '@/offline/db'
import { sync } from '@/offline/sync'
import type { Bootstrap, PosCategory, PosProduct } from './types'

export function useBinding() {
  const [binding, setBinding] = React.useState<TerminalBinding | null | undefined>(undefined)
  React.useEffect(() => {
    void getKV<TerminalBinding>(bindingKey).then((b) => setBinding(b ?? null))
  }, [])
  const save = React.useCallback(async (b: TerminalBinding | null) => {
    if (b) await setKV(bindingKey, b)
    else await db.kv.delete(bindingKey)
    setBinding(b)
  }, [])
  return [binding, save] as const
}

/** Server bootstrap, falling back to the last copy saved on this terminal when offline. */
export function useBootstrap(terminalId: number | null) {
  const [data, setData] = React.useState<Bootstrap | null>(null)
  const [error, setError] = React.useState<unknown>(null)
  const [offline, setOffline] = React.useState(false)
  const [loading, setLoading] = React.useState(true)
  const load = React.useCallback(async () => {
    if (!terminalId) return
    setLoading(true)
    try {
      const fresh = await api<Bootstrap>('pos/bootstrap/', { query: { terminal: terminalId }, timeoutMs: 8000 })
      await setKV(bootstrapKey(terminalId), fresh)
      setData(fresh)
      setOffline(false)
      setError(null)
      sync.reportReachable(true)
    } catch (err) {
      if (err instanceof ApiError && err.isNetwork) {
        const cached = await getKV<Bootstrap>(bootstrapKey(terminalId))
        setOffline(true)
        sync.reportReachable(false)
        if (cached) setData(cached)
        else setError(err)
      } else {
        setError(err)
      }
    } finally {
      setLoading(false)
    }
  }, [terminalId])
  React.useEffect(() => {
    void load()
  }, [load])
  const update = React.useCallback(async (patch: Partial<Bootstrap>) => {
    setData((d) => {
      if (!d) return d
      const next = { ...d, ...patch }
      void setKV(bootstrapKey(next.terminal.id), next)
      return next
    })
  }, [])
  return { data, error, offline, loading, reload: load, update }
}

export interface Catalogue {
  products: PosProduct[]
  categories: PosCategory[]
  version: string | null
  byBarcode: Map<string, PosProduct>
  byId: Map<number, PosProduct>
}

function index(products: PosProduct[], categories: PosCategory[], version: string | null): Catalogue {
  const byBarcode = new Map<string, PosProduct>()
  const byId = new Map<number, PosProduct>()
  for (const p of products) {
    byId.set(p.id, p)
    for (const code of p.barcodes) byBarcode.set(code, p)
  }
  const sorted = [...categories].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
  return { products, categories: sorted, version, byBarcode, byId }
}

/** Catalogue kept in IndexedDB and refreshed from the server when online. */
export function useCatalogue(terminalId: number | null) {
  const [cat, setCat] = React.useState<Catalogue | null>(null)
  const [refreshedAt, setRefreshedAt] = React.useState<Date | null>(null)
  const refresh = React.useCallback(async () => {
    if (!terminalId) return
    try {
      const res = await api<{ version: string; products: PosProduct[]; categories: PosCategory[] }>('pos/catalogue/', {
        query: { terminal: terminalId }, timeoutMs: 20000,
      })
      await db.transaction('rw', db.products, db.categories, db.kv, async () => {
        await db.products.clear()
        await db.products.bulkPut(res.products)
        await db.categories.clear()
        await db.categories.bulkPut(res.categories)
        await db.kv.put({ key: catalogueVersionKey, value: res.version })
      })
      setCat(index(res.products, res.categories, res.version))
      setRefreshedAt(new Date())
      sync.reportReachable(true)
    } catch (err) {
      if (err instanceof ApiError && err.isNetwork) sync.reportReachable(false)
    }
  }, [terminalId])
  React.useEffect(() => {
    let cancelled = false
    void (async () => {
      const [products, categories, version] = await Promise.all([
        db.products.toArray(), db.categories.toArray(), getKV<string>(catalogueVersionKey),
      ])
      if (!cancelled && products.length) setCat((c) => c ?? index(products, categories, version ?? null))
      await refresh()
      if (!cancelled) setCat((c) => c ?? index(products, categories, version ?? null))
    })()
    const t = setInterval(() => void refresh(), 5 * 60 * 1000)
    return () => {
      cancelled = true
      clearInterval(t)
    }
  }, [refresh])
  return { catalogue: cat, refresh, refreshedAt }
}

export function useSyncState() {
  const [s, setS] = React.useState(sync.snapshot)
  React.useEffect(() => sync.subscribe(setS), [])
  return s
}
