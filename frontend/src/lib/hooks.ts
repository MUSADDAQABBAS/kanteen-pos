import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query'
import * as React from 'react'
import { toast } from 'sonner'
import { errorMessage } from './api'

/** Mutation that shows a toast on success/failure and invalidates the given query keys. */
export function useAction<TVars, TResult>(
  fn: (vars: TVars) => Promise<TResult>,
  opts: { success?: string | ((r: TResult) => string); invalidate?: QueryKey[]; onSuccess?: (r: TResult) => void } = {},
) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: async (result) => {
      for (const key of opts.invalidate ?? []) await qc.invalidateQueries({ queryKey: key })
      if (opts.success) toast.success(typeof opts.success === 'function' ? opts.success(result) : opts.success)
      opts.onSuccess?.(result)
    },
    onError: (err) => {
      toast.error(errorMessage(err))
    },
  })
}

export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = React.useState(value)
  React.useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

/** Field errors from a DRF validation error response. */
export function fieldErrors(err: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  const errors = (err as { errors?: Record<string, unknown> } | null)?.errors
  if (errors && typeof errors === 'object') {
    for (const [k, v] of Object.entries(errors)) {
      const msg = Array.isArray(v) ? v[0] : v
      if (typeof msg === 'string') out[k] = msg
    }
  }
  return out
}
