import { useEffect, useRef, useState, type ReactNode } from 'react'

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal()
  }, [])
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="dialog-title">
      <h2 id="dialog-title">{title}</h2>
      {children}
    </dialog>
  )
}

/** A short message at the bottom of the screen that goes away by itself. */
export function useToast(): [ReactNode, (message: string) => void] {
  const [message, setMessage] = useState('')
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 5000)
    return () => clearTimeout(timer)
  }, [message])
  return [<div className="toast" role="status">{message}</div>, setMessage]
}

const OTHER = '\u0000other'

type PickProps = { label: string; name: string; options: string[]; value?: string; none?: string; onPick?: (value: string) => void }

/** A list of known choices, plus "Something else…" to type a new one. */
export function Pick({ label, name, options, value = '', none, onPick }: PickProps) {
  const all = value && !options.includes(value) ? [...options, value] : options
  const [chosen, setChosen] = useState(value)
  const typing = chosen === OTHER
  return (
    <>
      <label>
        {label}
        <select name={typing ? undefined : name} value={chosen} required={none === undefined}
          onChange={(e) => { setChosen(e.target.value); onPick?.(e.target.value === OTHER ? '' : e.target.value) }}>
          <option value="" disabled={none === undefined}>{none ?? 'Choose…'}</option>
          {all.map((o) => <option key={o}>{o}</option>)}
          <option value={OTHER}>Something else…</option>
        </select>
      </label>
      {typing && <input name={name} aria-label={`New ${label.toLowerCase()}`} placeholder={`New ${label.toLowerCase()}`} maxLength={40} required autoFocus />}
    </>
  )
}

// Starting colors. Any other color can be typed in, and its shade is saved with the item.
const SHADES: Record<string, string> = {
  Blue: '#b4d4ff', Purple: '#c9a3c8', Pink: '#ffc2c2', Red: '#d4453a', Green: '#6fa56f', White: '#ffffff', Brown: '#8a5a3c',
  Orange: '#f08a3c', Tan: '#d9b98c', Yellow: '#f4a00e', Black: '#222222', Gray: '#9a9a9a',
}

/** A color's name and its shade, sent as `name` and `shadeName`. */
export function ColorPick({ label, name, shadeName, value, shade }: { label: string; name: string; shadeName: string; value?: string; shade?: string | null }) {
  const [now, setNow] = useState(shade ?? SHADES[value ?? ''] ?? '#cccccc')
  return (
    <div className="color">
      <div className="stack">
        <Pick label={label} name={name} options={Object.keys(SHADES)} value={value} onPick={(c) => { if (SHADES[c]) setNow(SHADES[c]) }} />
      </div>
      <label>Shade<input type="color" name={shadeName} value={now} onChange={(e) => setNow(e.target.value)} /></label>
    </div>
  )
}
