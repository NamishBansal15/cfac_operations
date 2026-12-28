import { useState } from 'react'
import { ItemIcon } from './Flower.tsx'
import { fullName, type Data, type Row } from './lib/inventory.ts'
import { amount } from './lib/text.ts'

/** How many of each item, by item ID, as typed. */
export type Chosen = Record<string, string>

export const pickedFrom = (rows: Row[], chosen: Chosen) => rows.filter((r) => (chosen[r.id] ?? '') !== '' && chosen[r.id] !== '0')
export const asThings = (rows: Row[], chosen: Chosen) => rows.map((r) => ({ item: r.id, quantity: Number(chosen[r.id]) }))

type Props = {
  rows: Row[]
  types: Data['types']
  chosen: Chosen
  onChange: (id: string, value: string) => void
  /** Shows how many there are and stops at that number. */
  limited?: boolean
}

/** A list of items with a box to type how many of each. */
export function PickList({ rows, types, chosen, onChange, limited }: Props) {
  const [search, setSearch] = useState('')
  const [type, setType] = useState('')
  const long = rows.length > 6
  const listed = rows.filter((r) =>
    (!type || r.type_key === type || (type === 'clicker' && r.category_key === 'switches'))
    && search.toLowerCase().split(/\s+/).every((word) => `${fullName(r)} ${r.about} ${r.category.name}`.toLowerCase().includes(word)))
  const both = types.filter((t) => rows.some((r) => r.type_key === t.key))
  return (
    <>
      {long && (
        <input type="search" aria-label="Search items" placeholder="Search items" value={search} onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} />
      )}
      {long && both.length > 1 && (
        <div className="chips">
          {both.map((t) => (
            <button key={t.key} type="button" className="chip" aria-pressed={type === t.key} onClick={() => setType(type === t.key ? '' : t.key)}>{`${t.name} only`}</button>
          ))}
        </div>
      )}
      <div className="pick">
        {listed.length === 0 && <p className="soft">Nothing matches.</p>}
        {listed.map((r) => (
          <label key={r.id}>
            <ItemIcon category={r.category_key} type={r.type_key} swatch={r.swatch} bud={r.bud_swatch} />
            <span className="grow">
              {r.name}
              <small>{[r.about || r.category.name, r.about && r.category.name.toLowerCase()].filter(Boolean).join(' ')}</small>
              {limited && <small>{r.category.unit === 'grams' ? `Whole spool, ${amount(r.total, 'grams')} left` : `Has ${amount(r.total, r.category.unit)}`}</small>}
            </span>
            {r.category.unit === 'grams' ? (
              <input type="checkbox" aria-label={fullName(r)} checked={!!chosen[r.id]} onChange={(e) => onChange(r.id, e.target.checked ? String(r.total) : '')} />
            ) : (
              <input type="number" inputMode="numeric" aria-label={`How many ${fullName(r)}`} placeholder="0" min="0" max={limited ? r.total : 100000} step="1"
                value={chosen[r.id] ?? ''} onChange={(e) => onChange(r.id, e.target.value)} />
            )}
          </label>
        ))}
      </div>
    </>
  )
}
