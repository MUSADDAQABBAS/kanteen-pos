import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as React from 'react'
import { api, ApiError } from '@/lib/api'
import { setCurrencySymbol } from '@/lib/format'
import { db, getKV, setKV } from '@/offline/db'
import { sync } from '@/offline/sync'
import type { BusinessSettings, Me } from '@/lib/types'

interface AuthState {
  me: Me | null
  settings: BusinessSettings | null
  loading: boolean
  /** Server unreachable and no cached identity. */
  error: unknown
  refresh: () => Promise<void>
  signOut: () => Promise<void>
  setMe: (me: Me) => void
}

const AuthContext = React.createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient()
  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        const me = await api<Me | null>('auth/me/', { timeoutMs: 8000 })
        if (!me) await db.kv.delete('me')
        return me
      } catch (err) {
        if (err instanceof ApiError && (err.status === 403 || err.status === 401)) return null
        // Offline: keep working as the last signed-in user (the server still checks the session on sync).
        if (err instanceof ApiError && err.isNetwork) {
          const cached = await getKV<Me>('me')
          if (cached) return cached
        }
        throw err
      }
    },
    staleTime: 5 * 60 * 1000,
    retry: false,
  })
  const me = meQuery.data ?? null
  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: async () => {
      try {
        const s = await api<BusinessSettings>('settings/', { timeoutMs: 8000 })
        await setKV('settings', s)
        return s
      } catch (err) {
        const cached = err instanceof ApiError && err.isNetwork ? await getKV<BusinessSettings>('settings') : undefined
        if (cached) return cached
        throw err
      }
    },
    enabled: !!me,
    staleTime: 5 * 60 * 1000,
  })
  React.useEffect(() => {
    if (settingsQuery.data) setCurrencySymbol(settingsQuery.data.currency_symbol)
  }, [settingsQuery.data])
  React.useEffect(() => {
    sync.setUser(me?.id ?? null)
    // Remember who is signed in so the sale screen can start while offline.
    if (me) void setKV('me', me)
  }, [me])

  const value = React.useMemo<AuthState>(
    () => ({
      me,
      settings: settingsQuery.data ?? null,
      loading: meQuery.isPending,
      error: meQuery.error,
      refresh: async () => {
        await qc.invalidateQueries({ queryKey: ['me'] })
      },
      signOut: async () => {
        try {
          await api('auth/logout/', { method: 'POST' })
        } finally {
          await db.kv.delete('me')
          qc.clear()
          qc.setQueryData(['me'], null)
        }
      },
      setMe: (m: Me) => qc.setQueryData(['me'], m),
    }),
    [me, settingsQuery.data, meQuery.isPending, meQuery.error, qc],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const ctx = React.useContext(AuthContext)
  if (!ctx) throw new Error('useAuth outside AuthProvider')
  return ctx
}

/** For components rendered only when signed in. */
export function useMe(): Me {
  const { me } = useAuth()
  if (!me) throw new Error('useMe used while signed out')
  return me
}
