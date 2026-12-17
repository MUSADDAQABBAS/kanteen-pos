import { describe, expect, it } from 'vitest'
import { ScanDetector } from './scanner'

function type(d: ScanDetector, text: string, start: number, gap: number): string | null {
  let t = start
  let out: string | null = null
  for (const ch of [...text, 'Enter']) {
    out = d.feed(ch === 'Enter' ? 'Enter' : ch, t)
    t += gap
  }
  return out
}

describe('ScanDetector', () => {
  it('detects a fast burst ending in Enter', () => {
    expect(type(new ScanDetector({ maxInterval: 35, minLength: 4 }), '0089612345', 1000, 8)).toBe('0089612345')
  })
  it('ignores human typing', () => {
    expect(type(new ScanDetector({ maxInterval: 35, minLength: 4 }), '12345', 1000, 120)).toBeNull()
  })
  it('ignores too-short codes', () => {
    expect(type(new ScanDetector({ maxInterval: 35, minLength: 4 }), '12', 1000, 5)).toBeNull()
  })
  it('drops slow keys typed before a scan', () => {
    const d = new ScanDetector({ maxInterval: 35, minLength: 4 })
    d.feed('x', 0)
    expect(type(d, '4006381333931', 500, 6)).toBe('4006381333931')
  })
  it('tolerates an occasional slow key', () => {
    const d = new ScanDetector({ maxInterval: 35, minLength: 4 })
    const times = [0, 10, 20, 90, 100, 110, 120, 130]
    'ABCDEFGH'.split('').forEach((c, i) => d.feed(c, times[i]!))
    expect(d.feed('Enter', 140)).toBe('ABCDEFGH')
  })
  it('ignores fast-ish human typing', () => {
    expect(type(new ScanDetector({ maxInterval: 35, minLength: 4 }), 'hello', 0, 70)).toBeNull()
  })
})
