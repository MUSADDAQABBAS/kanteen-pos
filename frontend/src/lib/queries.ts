import { useQuery } from '@tanstack/react-query'
import * as React from 'react'
import { useMe } from '@/auth/AuthProvider'
import { api, apiAll } from './api'
import type { Category, OutletRef, Supplier, Unit } from './types'

export function useCategories() {
  return useQuery({ queryKey: ['categories'], queryFn: () => api<Category[]>('categories/'), staleTime: 60_000 })
}
export function useUnits() {
  return useQuery({ queryKey: ['units'], queryFn: () => api<Unit[]>('units/'), staleTime: 60_000 })
}
export function useSuppliers(activeOnly = false) {
  return useQuery({
    queryKey: ['suppliers', 'all', activeOnly],
    queryFn: () => apiAll<Supplier>('suppliers/', activeOnly ? { is_active: true } : undefined),
    staleTime: 30_000,
  })
}

/** The outlet the user is working on in back-office screens, remembered on this device. */
export function useOutletChoice(): [OutletRef | null, (id: number) => void, OutletRef[]] {
  const me = useMe()
  const key = `cm-outlet-${me.id}`
  const [id, setId] = React.useState<number | null>(() => Number(localStorage.getItem(key)) || null)
  const outlets = me.outlets
  const current = outlets.find((o) => o.id === id) ?? outlets[0] ?? null
  const choose = React.useCallback((next: number) => {
    localStorage.setItem(key, String(next))
    setId(next)
  }, [key])
  return [current, choose, outlets]
}
