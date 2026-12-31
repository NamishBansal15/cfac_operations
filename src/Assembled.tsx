import { useState } from 'react'
import { GotSomething } from './GotSomething.tsx'
import type { Data, Row } from './lib/inventory.ts'
import { useMe } from './lib/me.ts'
import { supabase } from './lib/supabase.ts'
import { counted, savingError } from './lib/text.ts'
import { FormError, useSubmit } from './pages/SignedOut.tsx'
import { Dialog } from './parts.tsx'
import { Printed } from './Printed.tsx'

type Props = {
  data: Data
  /** Something else was logged on the way, so the counts need reading again. */
  onSaved: (message: string) => void
  onClose: () => void
  onDone: (message: string) => void
}

/** Turns parts into finished clickers or spinners. */
export function Assembled({ data, onSaved, onClose, onDone }: Props) {
  const me = useMe()
  const mine = data.holders.find((h) => h.person_id === me.person.id)!.id
  const [type, setType] = useState(data.types[0]?.key ?? '')
  const [picks, setPicks] = useState<Record<string, string>>({})
  const [typed, setTyped] = useState('')
  const [detour, setDetour] = useState<'printed' | 'got'>()
  const [request] = useState(() => crypto.randomUUID())

  const have = (r: Row) => r.held.find((h) => h.holder.id === mine)?.quantity ?? 0
  const order = ['flowers', 'buds']
  const place = (key: string) => (order.indexOf(key) + 1 || 9)
  const needs = data.recipe.filter((r) => r.type_key === type).sort((a, b) => place(a.category_key) - place(b.category_key)).map((need) => {
    const choices = data.rows
      .filter((r) => r.category_key === need.category_key && (r.type_key === type || r.type_key === null))
      .sort((a, b) => Math.sign(have(b)) - Math.sign(have(a)))
    const picked = choices.find((r) => r.id === picks[`${type} ${need.category_key}`]) ?? (choices.length === 1 ? choices[0] : undefined)
    return { ...need, choices, picked, one: counted(1, need.category_key).slice(2) }
  })
  const n = Number(typed)
  const whole = Number.isInteger(n) && n > 0 && n <= 100000
  const ready = needs.length > 0 && needs.every((x) => x.picked)
  const missing = ready && whole ? needs.map((x) => ({ ...x, lacks: n * x.quantity - have(x.picked!) })).filter((x) => x.lacks > 0) : []
  const name = data.types.find((t) => t.key === type)?.name.toLowerCase() ?? ''

  const { busy, error, onSubmit } = useSubmit(async (form) => {
    if (!ready) return 'Choose every part.'
    if (!whole) return 'Enter how many you finished.'
    const { error } = await supabase.rpc('assemble', {
      request, holder: mine, parts: needs.map((x) => x.picked!.id), amount: n, reason: String(form.get('note')),
    })
    if (error) return savingError(error)
    onDone(`${counted(n, `finished ${name}s`)} added, and the parts were taken off.`)
  })

  const back = (message: string) => { setDetour(undefined); onSaved(message) }
  if (detour === 'printed') {
    const start = Object.fromEntries(missing.filter((x) => x.picked!.category.printed).map((x) => [x.picked!.id, String(x.lacks)]))
    return <Printed data={data} start={start} onClose={() => setDetour(undefined)} onDone={back} />
  }
  if (detour === 'got') return <GotSomething data={data} onClose={() => setDetour(undefined)} onDone={back} />
  return (
    <Dialog title="I assembled something" onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        <div className="chips">
          {data.types.map((t) => <button key={t.key} type="button" className="chip" aria-pressed={type === t.key} onClick={() => setType(t.key)}>{`${t.name}s`}</button>)}
        </div>
        {needs.map((x) => (
          <label key={x.category_key}>
            {`Which ${x.one}?`}
            <select value={x.picked?.id ?? ''} onChange={(e) => setPicks({ ...picks, [`${type} ${x.category_key}`]: e.target.value })}>
              <option value="" disabled>Choose…</option>
              {x.choices.map((r) => <option key={r.id} value={r.id}>{`${[r.theme, r.name].filter(Boolean).join(' ')}, you have ${have(r)}`}</option>)}
            </select>
          </label>
        ))}
        <label>
          How many did you finish?
          <input type="number" inputMode="numeric" min="1" max="100000" step="1" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </label>
        {ready && <p className="soft">You have the parts for {Math.min(...needs.map((x) => Math.floor(have(x.picked!) / x.quantity)))}. They’ll be taken off your stuff.</p>}
        {missing.length > 0 && (
          <div className="note stack">
            <b>Log your parts first</b>
            <p>The app thinks you’re missing {missing.map((x) => counted(x.lacks, `${x.picked!.name} ${x.category_key}`)).join(' and ')}. How did you get them?</p>
            {missing.some((x) => x.picked!.category.printed) && <button type="button" className="btn alt" onClick={() => setDetour('printed')}>I printed them</button>}
            <button type="button" className="btn alt" onClick={() => setDetour('got')}>Someone gave them to me, or they’re new</button>
          </div>
        )}
        <label>Note (optional)<input name="note" maxLength={200} autoComplete="off" /></label>
        <FormError>{error}</FormError>
        <div className="end">
          <button className="btn" disabled={busy || missing.length > 0}>{busy ? 'Saving…' : whole ? `Add ${n} finished` : 'Add'}</button>
        </div>
      </form>
    </Dialog>
  )
}
