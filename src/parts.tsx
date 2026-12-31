import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'

/** A pop-up. The X, the Escape key and a tap outside all close it. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const typed = useRef(false)
  const pressedOutside = useRef(false)
  useEffect(() => {
    if (ref.current?.open) return
    ref.current?.showModal()
    heading.current?.focus()
  }, [])

  const outside = (e: MouseEvent) => {
    const box = ref.current!.getBoundingClientRect()
    return e.target === ref.current
      && (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)
  }
  const onClick = (e: MouseEvent) => {
    // Both the press and the release must be outside, so selecting text and letting go out there doesn't close it.
    if (!pressedOutside.current || !outside(e)) return
    // A stray tap shouldn't lose what someone typed, or a password that's shown only once.
    const atRisk = typed.current || ref.current!.querySelector('.secret')
    if (!atRisk || window.confirm('Close this? Anything you haven’t saved will be lost.')) ref.current!.close()
  }

  return (
    <dialog ref={ref} aria-labelledby="dialog-title"
      // A pop-up opened from this one, such as a photo, also reports its closing here.
      onClose={(e) => { if (e.target === ref.current) onClose() }} onChange={() => { typed.current = true }}
      onMouseDown={(e) => { pressedOutside.current = outside(e) }} onClick={onClick}>
      <div className="head">
        <h2 id="dialog-title" ref={heading} tabIndex={-1}>{title}</h2>
        <button type="button" className="x" aria-label="Close" onClick={() => ref.current!.close()}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
      </div>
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

type PickProps = { label: string; name: string; options: string[]; value?: string; none?: string }

/** A list of known choices, plus "Something else…" to type a new one. */
export function Pick({ label, name, options, value = '', none }: PickProps) {
  const all = value && !options.includes(value) ? [...options, value] : options
  const [chosen, setChosen] = useState(value)
  const typing = chosen === OTHER
  return (
    <>
      <label>
        {label}
        <select name={typing ? undefined : name} value={chosen} required={none === undefined}
          onChange={(e) => setChosen(e.target.value)}>
          <option value="" disabled={none === undefined}>{none ?? 'Choose…'}</option>
          {all.map((o) => <option key={o}>{o}</option>)}
          <option value={OTHER}>Something else…</option>
        </select>
      </label>
      {typing && <input name={name} aria-label={`New ${label.toLowerCase()}`} placeholder={`New ${label.toLowerCase()}`} maxLength={40} required autoFocus />}
    </>
  )
}

type ChooseProps = { label: string; name: string; options: string[]; value: string; onPick: (value: string) => void }

/** A list where only the choices on it are allowed. */
export const Choose = ({ label, name, options, value, onPick }: ChooseProps) => (
  <label>
    {label}
    <select name={name} value={value} required onChange={(e) => onPick(e.target.value)}>
      <option value="" disabled>Choose…</option>
      {options.map((o) => <option key={o}>{o}</option>)}
    </select>
  </label>
)
