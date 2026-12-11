let context: AudioContext | null = null
export type Cue = 'ready' | 'answer' | 'strike' | 'reveal'

const notes: Record<Cue, readonly number[]> = {
  ready: [392, 494, 587], answer: [523, 659], strike: [155, 116], reveal: [392, 494, 587, 784],
}

// Browsers require a user gesture to unlock Web Audio before room events can sound.
export function unlockAudio() {
  try {
    if (!context) context = new AudioContext()
    if (context.state === 'suspended') void context.resume().catch(() => {})
  } catch { /* Text feedback covers browsers without Web Audio. */ }
}

export function sound(cue: Cue) {
  if (!context || context.state !== 'running') return
  const ctx = context
  for (const [index, frequency] of notes[cue].entries()) {
    const start = ctx.currentTime + index * 0.09
    const oscillator = ctx.createOscillator()
    const gain = ctx.createGain()
    oscillator.type = cue === 'strike' ? 'triangle' : 'sine'
    oscillator.frequency.value = frequency
    gain.gain.setValueAtTime(0.001, start)
    gain.gain.exponentialRampToValueAtTime(0.09, start + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16)
    oscillator.connect(gain).connect(ctx.destination)
    oscillator.start(start)
    oscillator.stop(start + 0.17)
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect() }
  }
}
