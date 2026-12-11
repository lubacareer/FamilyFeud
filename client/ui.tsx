import { useEffect, useRef, type ReactNode } from 'react'
import type { Mode, Team } from '../shared/protocol'

export const modeNames: Record<Mode, string> = { 'head-to-head': 'Head to Head', families: 'Family Battle' }
export const teamNames: Record<Team, string> = { gold: 'Gold', blue: 'Blue' }

type IconName = 'signal' | 'people' | 'bolt' | 'volume' | 'mute' | 'plus' | 'arrow' | 'key' | 'rooms' | 'book' | 'close' | 'chat' | 'trophy' | 'computer'
const symbols: Partial<Record<IconName, string>> = { bolt: 'ϟ', plus: '+', arrow: '→', close: '×', trophy: '★' }

export function Icon({ name }: { name: IconName }) {
  return <span aria-hidden="true" className={`icon icon-${name}`}>{symbols[name]}</span>
}

export function ModeIcon({ mode }: { mode: Mode }) {
  return <span aria-hidden="true" className={`mode-icon ${mode}`}><Icon name={mode === 'families' ? 'people' : 'bolt'} /></span>
}

export function Logo() {
  return <div className="brand"><span className="brand-mark" aria-hidden="true">S<span>N</span></span><span className="brand-name">Survey Night</span></div>
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} className="dialog" aria-labelledby="dialog-title" onCancel={onClose}
    onClick={event => { if (event.target === ref.current && ref.current) {
      const bounds = ref.current.getBoundingClientRect()
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose()
    } }}>
    <header className="dialog-header"><h2 id="dialog-title">{title}</h2><button className="icon-btn" aria-label="Close dialog" onClick={onClose}><Icon name="close" /></button></header>
    {children}
  </dialog>
}

export function ModeDescriptions() {
  return <div className="mode-list">
    <div><ModeIcon mode="head-to-head" /><section><h3>Head to Head</h3><p>Everyone guesses the same survey. The highest score wins.</p></section></div>
    <div><ModeIcon mode="families" /><section><h3>Family Battle</h3><p>Two teams face off. Take the board, avoid strikes, and steal points.</p></section></div>
  </div>
}

export function storageRead(key: string) {
  try { return localStorage.getItem(key) ?? '' } catch { return '' }
}

export function storageWrite(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* Game controls also work without browser storage. */ }
}
