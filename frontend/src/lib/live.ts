import { useQueryClient } from '@tanstack/react-query'
import * as React from 'react'

/** Websocket for live updates; invalidates the given queries (debounced) on every event. */
export function useLiveUpdates(keys: string[][]): 'live' | 'connecting' | 'off' {
  const qc = useQueryClient()
  const [state, setState] = React.useState<'live' | 'connecting' | 'off'>('connecting')
  const keysRef = React.useRef(keys)
  keysRef.current = keys
  React.useEffect(() => {
    let ws: WebSocket | null = null
    let retry = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let debounce: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    const connect = () => {
      setState('connecting')
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/live/`)
      ws.onopen = () => { retry = 0; setState('live') }
      ws.onmessage = () => {
        clearTimeout(debounce)
        debounce = setTimeout(() => keysRef.current.forEach((k) => void qc.invalidateQueries({ queryKey: k })), 800)
      }
      ws.onclose = () => {
        if (stopped) return
        setState('off')
        timer = setTimeout(connect, Math.min(30000, 1000 * 2 ** retry++))
      }
    }
    connect()
    return () => { stopped = true; clearTimeout(timer); clearTimeout(debounce); ws?.close() }
  }, [qc])
  return state
}
