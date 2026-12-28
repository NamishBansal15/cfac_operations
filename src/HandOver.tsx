import { useState } from 'react'
import { fullName, heldBy, type Data } from './lib/inventory.ts'
import { useMe } from './lib/me.ts'
import { supabase } from './lib/supabase.ts'
import { amount, counted, stockError } from './lib/text.ts'
import { FormError, useSubmit } from './pages/SignedOut.tsx'
import { Dialog } from './parts.tsx'
import { asThings, pickedFrom, PickList, type Chosen } from './PickList.tsx'

type Props = {
  data: Data
  /** Holder IDs. An empty one asks the person to choose. */
  from: string
  to: string
  /** An item to show first, when this was opened from that item. */
  item?: string
  /** Starts with a choice between giving and getting. */
  bothWays?: boolean
  onClose: () => void
  onDone: (message: string) => void
}

/** Moves things from one person to another. */
export function HandOver({ data, from: firstFrom, to: firstTo, item, bothWays, onClose, onDone }: Props) {
  const me = useMe()
  const manage = me.can('stock.manage')
  const mine = data.holders.find((h) => h.person_id === me.person.id)!.id
  const [from, setFrom] = useState(firstFrom)
  const [to, setTo] = useState(firstTo)
  const [chosen, setChosen] = useState<Chosen>({})
  // One ID for this hand-over, so trying again after a bad connection can't save it twice.
  const [request] = useState(() => crypto.randomUUID())

  const people = data.holders.filter((h) => h.kind !== 'outside')
  const active = people.filter((h) => h.active)
  // An admin can still collect from someone who was deactivated.
  const givers = people.filter((h) => h.active || (manage && data.rows.some((r) => r.held.some((x) => x.holder.id === h.id))))
  const theirs = heldBy(data.rows, from).sort((a, b) => Number(b.id === item) - Number(a.id === item))
  const picked = pickedFrom(theirs, chosen)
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
      things: asThings(picked, chosen),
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

  return (
    <Dialog title="Hand over" onClose={onClose}>
      <form onSubmit={onSubmit} noValidate={from !== '' && to !== ''}>
        {bothWays && (
          <div className="chips">
            <button type="button" className="chip" aria-pressed={from === mine} onClick={() => { chooseFrom(mine); setTo('') }}>I’m giving</button>
            <button type="button" className="chip" aria-pressed={to === mine} onClick={() => { chooseFrom(''); setTo(mine) }}>I’m getting</button>
          </div>
        )}
        <div className="pair">
          {select('From', from, givers, chooseFrom)}
          {select('To', to, active, chooseTo)}
        </div>
        {from && theirs.length === 0 && <p className="note">{from === mine ? 'You don’t have anything right now.' : `${name(from)} doesn’t have anything right now.`}</p>}
        {theirs.length > 0 && (
          <div className="stack">
            <div className="end">
              <button type="button" className="link" onClick={() => setChosen(picked.length === theirs.length ? {} : Object.fromEntries(theirs.map((r) => [r.id, String(r.total)])))}>
                {picked.length === theirs.length ? 'Choose nothing' : 'Choose everything'}
              </button>
            </div>
            {/* The key clears the search when someone else is chosen. */}
            <PickList key={from} rows={theirs} types={data.types} chosen={chosen} limited onChange={(id, value) => setChosen((now) => ({ ...now, [id]: value }))} />
          </div>
        )}
        <label>Note (optional)<input name="note" maxLength={200} autoComplete="off" /></label>
        <FormError>{error}</FormError>
        <div className="end">
          <button className="btn" disabled={busy || picked.length === 0}>
            {busy ? 'Saving…' : picked.length ? `Hand over ${counted(picked.length, 'items')}` : 'Hand over'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
