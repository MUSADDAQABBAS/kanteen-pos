import * as React from 'react'
import { ScanDetector } from './scanner'

function isTextField(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false
  if (el instanceof HTMLTextAreaElement) return true
  return el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit'].includes(el.type)
}

/** Set a React-controlled input's value so React sees the change. */
function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

/**
 * Listen for scanner input anywhere on the page. Works without focus on a box. If a text box had
 * focus, the scanned characters are removed from it again. Inputs marked data-scan="native" keep
 * the scan (e.g. the barcode field of the product form).
 */
export function useScanner(onScan: (code: string) => void, opts: { maxInterval: number; minLength: number; enabled?: boolean }) {
  const cb = React.useRef(onScan)
  React.useEffect(() => {
    cb.current = onScan
  }, [onScan])
  React.useEffect(() => {
    if (opts.enabled === false) return
    const detector = new ScanDetector({ maxInterval: opts.maxInterval, minLength: opts.minLength })
    // Value of the focused text box when the current burst of keys began, to undo a leaked scan.
    let snapshot: { el: HTMLInputElement | HTMLTextAreaElement; value: string } | null = null
    const handler = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return
      const target = document.activeElement
      if (target instanceof HTMLElement && target.dataset.scan === 'native') {
        detector.reset()
        snapshot = null
        return
      }
      const now = e.timeStamp || performance.now()
      if (e.key.length === 1 && detector.isBurstStart(now)) {
        snapshot = isTextField(target) ? { el: target, value: target.value } : null
      }
      const code = detector.feed(e.key, now)
      if (code) {
        e.preventDefault()
        e.stopPropagation()
        if (snapshot && snapshot.el === target && snapshot.el.value !== snapshot.value) setNativeValue(snapshot.el, snapshot.value)
        snapshot = null
        cb.current(code)
      }
    }
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  }, [opts.maxInterval, opts.minLength, opts.enabled])
}
