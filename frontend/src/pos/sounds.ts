/** Short beeps made with WebAudio: no files to download, works offline, no delay. */
let ctx: AudioContext | null = null

function tone(freq: number, start: number, ms: number, gain = 0.08): void {
  ctx ??= new AudioContext()
  const osc = ctx.createOscillator()
  const g = ctx.createGain()
  osc.type = 'square'
  osc.frequency.value = freq
  g.gain.value = gain
  osc.connect(g).connect(ctx.destination)
  const t = ctx.currentTime + start
  osc.start(t)
  osc.stop(t + ms / 1000)
}

export const sounds = {
  enabled: localStorage.getItem('cm-sound') !== 'off',
  ok(): void {
    if (this.enabled) tone(1760, 0, 60)
  },
  error(): void {
    if (!this.enabled) return
    tone(330, 0, 140, 0.1)
    tone(220, 0.18, 220, 0.1)
  },
  done(): void {
    if (!this.enabled) return
    tone(1320, 0, 70)
    tone(1760, 0.09, 90)
  },
  setEnabled(on: boolean): void {
    this.enabled = on
    localStorage.setItem('cm-sound', on ? 'on' : 'off')
  },
}
