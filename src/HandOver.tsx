import { useState } from 'react'
import { ItemIcon } from './Flower.tsx'
import { fullName, heldBy, type Data, type Row } from './lib/inventory.ts'
import { useMe } from './lib/me.ts'
import { supabase } from './lib/supabase.ts'
import { amount, counted, stockError } from './lib/text.ts'
import { FormError, useSubmit } from './pages/SignedOut.tsx'
import { Dialog } from './parts.tsx'

type Props = {
  data: Data
  /** Holder IDs. An empty one asks the person to choose. */
  from: string
  to: string
  /** An item to show first, when this was opened from that item. */
  item?: string
  onClose: () => void
  onDone: (message: string) => void
}

/** Moves things from one person to another. */
export function HandOver({ data, from: firstFrom, to: firstTo, item, onClose, onDone }: Props) {
  const me = useMe()
  const manage = me.can('stock.manage')
  const mine = data.holders.find((h) => h.person_id === me.person.id)!.id
  const [from, setFrom] = useState(firstFrom)
  const [to, setTo] = useState(firstTo)
  const [chosen, setChosen] = useState<Record<string, string>>({})
  const [search, setSearch] = useState('')
  // One ID for this hand-over, so trying again after a bad connection can't save it twice.
  const [request] = useState(() => crypto.randomUUID())

  const people = data.holders.filter((h) => h.kind !== 'outside')
  const active = people.filter((h) => h.active)
  // An admin can still collect from someone who was deactivated.
  const givers = people.filter((h) => h.active || (manage && data.rows.some((r) => r.held.some((x) => x.holder.id === h.id))))
  const theirs = heldBy(data.rows, from).sort((a, b) => Number(b.id === item) - Number(a.id === item))
  const listed = theirs.filter((r) =>
    search.toLowerCase().split(/\s+/).every((word) => `${fullName(r)} ${r.about} ${r.category.name}`.toLowerCase().includes(word)))
  const picked = theirs.filter((r) => (chosen[r.id] ?? '') !== '' && chosen[r.id] !== '0')
  const name = (id: string) => (id === mine ? 'you' : people.find((h) => h.id === id)?.name ?? '')

  const chooseFrom = (id: string) => {
    setFrom(id)
    setChosen({})
    // A volunteer has to be one of the two people.
    if (!manage && id !== mine) setTo(mine)
    else if (id === to) setTo('')
  }
  const chooseTo = (id: string) => {
    setTo(id)
    if (!manage && id !== mine && from !== mine) chooseFrom(mine)
    else if (id === from) chooseFrom('')
  }

  const { busy, error, onSubmit } = useSubmit(async (form) => {
    if (picked.length === 0) return 'Choose at least one thing.'
    for (const r of picked) {
      const n = Number(chosen[r.id])
      if (!Number.isInteger(n) || n < 1) return `Enter a whole number for ${fullName(r)}.`
      if (n > r.total) return `There are only ${amount(r.total, r.category.unit)} of ${fullName(r)}.`
    }
    const { error } = await supabase.rpc('hand_over', {
      request, giver: from, receiver: to, reason: String(form.get('note')),
      things: picked.map((r) => ({ item: r.id, quantity: Number(chosen[r.id]) })),
    })
    // Safe to press again: the request ID stops it from saving twice.
    if (error) return error.code ? stockError(error) : 'The connection dropped. Press the button again, and it won’t be counted twice.'
    onDone(`${counted(picked.length, 'items')} went from ${name(from)} to ${name(to)}.`)
  })

  const select = (label: string, value: string, options: typeof people, change: (id: string) => void) => (
    <label>
      {label}
      <select value={value} required onChange={(e) => change(e.target.value)}>
        <option value="" disabled>Choose…</option>
        {options.map((h) => <option key={h.id} value={h.id}>{h.id === mine ? `Me (${h.name})` : h.name}{!h.active && ' (deactivated)'}</option>)}
      </select>
    </label>
  )
  const set = (r: Row, value: string) => setChosen((now) => ({ ...now, [r.id]: value }))

  return (
    <Dialog title="Hand over" onClose={onClose}>
      <form onSubmit={onSubmit} noValidate={from !== '' && to !== ''}>
        <div className="pair">
          {select('From', from, givers, chooseFrom)}
          {select('To', to, active, chooseTo)}
        </div>
        {from && theirs.length === 0 && <p className="note">{from === mine ? 'You don’t have anything right now.' : `${name(from)} doesn’t have anything right now.`}</p>}
        {theirs.length > 0 && (
          <div>
            {theirs.length > 6 && (
              <input type="search" aria-label="Search items" placeholder="Search items" value={search} onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} />
            )}
            <div className="end">
              <button type="button" className="link" onClick={() => setChosen(picked.length === theirs.length ? {} : Object.fromEntries(theirs.map((r) => [r.id, String(r.total)])))}>
                {picked.length === theirs.length ? 'Choose nothing' : 'Choose everything'}
              </button>
            </div>
            <div className="pick">
              {listed.length === 0 && <p className="soft">Nothing matches.</p>}
              {listed.map((r) => (
                <label key={r.id}>
                  <ItemIcon category={r.category_key} type={r.type_key} swatch={r.swatch} bud={r.bud_swatch} />
                  <span className="grow">
                    {r.name}
                    <small>{[r.about || r.category.name, r.about && r.category.name.toLowerCase()].filter(Boolean).join(' ')}</small>
                    <small>{r.category.unit === 'grams' ? `Whole spool, ${amount(r.total, 'grams')} left` : `Has ${amount(r.total, r.category.unit)}`}</small>
                  </span>
                  {r.category.unit === 'grams' ? (
                    <input type="checkbox" aria-label={fullName(r)} checked={!!chosen[r.id]} onChange={(e) => set(r, e.target.checked ? String(r.total) : '')} />
                  ) : (
                    <input type="number" inputMode="numeric" aria-label={`How many ${fullName(r)}`} placeholder="0" min="0" max={r.total} step="1"
                      value={chosen[r.id] ?? ''} onChange={(e) => set(r, e.target.value)} />
                  )}
                </label>
              ))}
            </div>
          </div>
        )}
        <label>Note (optional)<input name="note" maxLength={200} autoComplete="off" /></label>
        <FormError>{error}</FormError>
        <div className="end">
          <button type="button" className="btn alt" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy || picked.length === 0}>
            {busy ? 'Saving…' : picked.length ? `Hand over ${counted(picked.length, 'items')}` : 'Hand over'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
