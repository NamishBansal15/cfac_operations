import { useState } from 'react'
import { AlreadyQuestion, NOTHING_NEW, useAlready } from './already.tsx'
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
  /** Whether you're giving or getting. Then the form only asks who the other person is. */
  side?: 'gave' | 'got'
  onClose: () => void
  onDone: (message: string) => void
}

/** Moves things from one person to another. */
export function HandOver({ data, from: firstFrom, to: firstTo, item, side, onClose, onDone }: Props) {
  const me = useMe()
  const manage = me.can('stock.manage')
  const mine = data.holders.find((h) => h.person_id === me.person.id)!.id
  const [from, setFrom] = useState(firstFrom)
  const [to, setTo] = useState(firstTo)
  const already = useAlready()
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
    already.forget()
    setFrom(id)
    setChosen({})
    // A volunteer has to be one of the two people.
    if (!manage && id !== mine) setTo(mine)
    else if (id === to) setTo('')
  }
  const chooseTo = (id: string) => {
    already.forget()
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
    // Both people may have logged the same hand-over.
    const skip = await already.check({ data, to, me: me.person.id, from: to === mine ? undefined : from, items: picked.map((r) => r.id) })
    if (!skip) return
    const saving = picked.filter((r) => !skip.has(r.id))
    if (saving.length === 0) return onDone(NOTHING_NEW)
    const { error } = await supabase.rpc('hand_over', {
      request, giver: from, receiver: to, reason: String(form.get('note')),
      things: asThings(saving, chosen),
    })
    // Safe to press again: the request ID stops it from saving twice.
    if (error) return error.code ? stockError(error) : 'The connection dropped. Press the button again, and it won’t be counted twice.'
    onDone(`${counted(saving.length, 'items')} went from ${name(from)} to ${name(to)}.`)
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
    <Dialog title={side === 'got' ? 'I got something' : side === 'gave' ? 'I gave something' : 'Hand over'} onClose={onClose}>
      <form onSubmit={onSubmit} noValidate={from !== '' && to !== ''}>
        {side === 'got' ? select('Who gave it to you?', from, givers.filter((h) => h.id !== mine), chooseFrom)
          : side === 'gave' ? select('Who did you give it to?', to, active.filter((h) => h.id !== mine), chooseTo) : (
            <div className="pair">
              {select('From', from, givers, chooseFrom)}
              {select('To', to, active, chooseTo)}
            </div>
          )}
        {from && theirs.length === 0 && <p className="note">{from === mine ? 'You don’t have anything right now.' : `${name(from)} doesn’t have anything right now.`}</p>}
        {theirs.length > 0 && (
          <div className="stack">
            <div className="end">
              <button type="button" className="link" onClick={() => { already.forget(); setChosen(picked.length === theirs.length ? {} : Object.fromEntries(theirs.map((r) => [r.id, String(r.total)]))) }}>
                {picked.length === theirs.length ? 'Choose nothing' : 'Choose everything'}
              </button>
            </div>
            {/* The key clears the search when someone else is chosen. */}
            <PickList key={from} rows={theirs} types={data.types} chosen={chosen} limited onChange={(id, value) => { already.forget(); setChosen((now) => ({ ...now, [id]: value })) }} />
          </div>
        )}
        {side === 'got' && from && <p className="soft">Something missing? Then the app thinks {name(from)} doesn’t have it. Ask an admin to check.</p>}
        <label>Note (optional)<input name="note" maxLength={200} autoComplete="off" /></label>
        <FormError>{error}</FormError>
        {already.found.length > 0 ? <AlreadyQuestion already={already} who={to === mine ? 'you' : name(to)} busy={busy} /> : (
          <div className="end">
            <button className="btn" disabled={busy || picked.length === 0}>
              {busy ? 'Saving…' : `${side === 'got' ? 'Add' : 'Hand over'}${picked.length ? ` ${counted(picked.length, 'items')}` : ''}`}
            </button>
          </div>
        )}
      </form>
    </Dialog>
  )
}
