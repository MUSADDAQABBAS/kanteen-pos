/**
 * USB barcode scanners act like keyboards that type very fast and finish with Enter.
 * ScanDetector decides from key timing whether a burst of keys was a scan.
 *
 * A pause longer than 4 × maxInterval starts a new burst. When Enter arrives, the burst is a
 * scan if it is long enough and its average gap between keys is at most maxInterval. Averaging
 * tolerates the odd slow key (busy CPU) while human typing (~80 ms+ per key) never qualifies.
 */
export interface ScanOptions {
  /** Max average milliseconds between keys of a scan. */
  maxInterval: number
  /** Shortest accepted barcode. */
  minLength: number
}

export class ScanDetector {
  private buffer = ''
  private gapSum = 0
  private last = -Infinity
  private readonly opts: ScanOptions

  constructor(opts: ScanOptions) {
    this.opts = opts
  }

  /** True if a key at this time would start a new burst. */
  isBurstStart(time: number): boolean {
    return time - this.last > this.opts.maxInterval * 4
  }

  /** Feed one key. Returns the barcode when Enter completes a fast burst, otherwise null. */
  feed(key: string, time: number): string | null {
    const gap = time - this.last
    const fresh = this.isBurstStart(time)
    this.last = time
    if (key === 'Enter') {
      const code = this.buffer
      const avg = code.length > 1 ? this.gapSum / (code.length - 1) : Infinity
      this.reset()
      return !fresh && code.length >= this.opts.minLength && avg <= this.opts.maxInterval ? code : null
    }
    if (key.length !== 1) {
      this.reset()
      return null
    }
    if (fresh || !this.buffer) {
      this.buffer = key
      this.gapSum = 0
    } else {
      this.buffer += key
      this.gapSum += gap
    }
    return null
  }

  reset(): void {
    this.buffer = ''
    this.gapSum = 0
  }
}
