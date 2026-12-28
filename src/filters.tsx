import { useEffect, useState } from 'react'
import { useRoute } from './lib/route.ts'

/** Filters live in the page's address, so they survive a refresh, the Back button and sharing a link. */
export function useFilters() {
  const { path, params } = useRoute()
  const go = (next: URLSearchParams) => {
    const query = next.toString()
    window.history.replaceState(null, '', `#${path}${query && '?' + query}`)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  }
  const set = (name: string, value: string) => {
    // Read the address again, because another filter may have changed since this was drawn.
    const next = new URLSearchParams(window.location.hash.split('?')[1])
    if (value) next.set(name, value)
    else next.delete(name)
    go(next)
  }
  return { params, set, clear: () => go(new URLSearchParams()), any: params.size > 0 }
}

export type Filters = ReturnType<typeof useFilters>

export function SearchFilter({ filters, label }: { filters: Filters; label: string }) {
  const now = filters.params.get('q') ?? ''
  const [typed, setTyped] = useState(now)
  useEffect(() => setTyped(now), [now]) // Clearing the filters empties the box too.
  useEffect(() => {
    if (typed.trim() === now) return
    const timer = setTimeout(() => filters.set('q', typed.trim()), 300)
    return () => clearTimeout(timer)
  }, [typed])
  return <input className="search" type="search" aria-label={label} placeholder={label} value={typed} onChange={(e) => setTyped(e.target.value)} />
}

type ChoiceProps = { filters: Filters; name: string; label: string; all: string; options: [value: string, name: string][] }

export function ChoiceFilter({ filters, name, label, all, options }: ChoiceProps) {
  const value = filters.params.get(name) ?? ''
  const missing = value && !options.some(([v]) => v === value)
  return (
    <select aria-label={label} className={value ? 'on' : undefined} value={value} onChange={(e) => filters.set(name, e.target.value)}>
      <option value="">{all}</option>
      {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      {missing && <option value={value}>Not on the list now</option>}
    </select>
  )
}

export function ChipFilter({ filters, name, value, children }: { filters: Filters; name: string; value: string; children: string }) {
  const on = filters.params.get(name) === value
  return <button className="chip" aria-pressed={on} onClick={() => filters.set(name, on ? '' : value)}>{children}</button>
}

export function DateFilter({ filters, name, label }: { filters: Filters; name: string; label: string }) {
  const value = filters.params.get(name) ?? ''
  return (
    <label className="date">
      {label}
      <input type="date" className={value ? 'on' : undefined} value={value} onChange={(e) => filters.set(name, e.target.value)} />
    </label>
  )
}
