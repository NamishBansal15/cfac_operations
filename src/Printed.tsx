import { useState } from 'react'
import { fullName, heldBy, type Data } from './lib/inventory.ts'
import { printJobs, shortages } from './lib/make.ts'
import { useMe } from './lib/me.ts'
import { supabase } from './lib/supabase.ts'
import { amount, counted, savingError } from './lib/text.ts'
import { FormError, useSubmit } from './pages/SignedOut.tsx'
import { Dialog } from './parts.tsx'
import { pickedFrom, PickList, type Chosen } from './PickList.tsx'

const OWN = 'own'
type Props = {
  data: Data
  /** Parts to fill in already, by item ID. */
  start?: Chosen
  onClose: () => void
  onDone: (message: string) => void
}

/** Logs flowers and buds you printed, and takes their filament off your spools. */
export function Printed({ data, start, onClose, onDone }: Props) {
  const me = useMe()
  const mine = data.holders.find((h) => h.person_id === me.person.id)!.id
  const [chosen, setChosen] = useState<Chosen>(start ?? {})
  const [picks, setPicks] = useState<Record<string, string[]>>({})
  // One ID for this entry, so trying again after a bad connection can't save it twice.
  const [request] = useState(() => crypto.randomUUID())

  const rows = data.rows.filter((r) => r.category.printed).sort((a, b) => Number(!!start?.[b.id]) - Number(!!start?.[a.id]))
  const picked = pickedFrom(rows, chosen)
  const pieces = picked.reduce((sum, r) => sum + (Number(chosen[r.id]) || 0), 0)
  const spools = heldBy(data.rows, mine).filter((r) => r.category.unit === 'grams')
  const jobs = printJobs(picked.map((row) => ({ row, quantity: Number(chosen[row.id]) || 0 })), data.sizes)
  // A spool in the same color picks itself, if there's only one.
  const spoolsFor = (key: string): string[] => {
    if (picks[key]) return picks[key]
    const same = spools.filter((s) => s.color.toLowerCase() === key)
    return same.length === 1 ? [same[0]!.id] : []
  }
  const using = Object.fromEntries(jobs.map((j) => [j.key, spoolsFor(j.key)]))
  const short = shortages(jobs, using, Object.fromEntries(spools.map((s) => [s.id, s.total])))

  const { busy, error, onSubmit } = useSubmit(async (form) => {
    for (const r of picked) {
      const n = Number(chosen[r.id])
      if (!Number.isInteger(n) || n < 1 || n > 100000) return `Enter a whole number for ${fullName(r)}.`
    }
    for (const j of jobs) {
      if (j.grams === null || using[j.key]![0] === OWN) continue
      if (!using[j.key]![0]) return `Choose which filament you used for ${j.color}.`
      if (short[j.key]) return `That’s ${amount(short[j.key]!, 'grams')} more than you have left for ${j.color}. Add another spool, or weigh yours first.`
    }
    const { error } = await supabase.rpc('log_prints', {
      request, holder: mine, reason: String(form.get('note')),
      prints: jobs.map((j) => (using[j.key]![0] === OWN ? { things: j.things, own: true } : { things: j.things, spools: j.grams === null ? [] : using[j.key] })),
    })
    if (error) return savingError(error)
    onDone(`${counted(pieces, 'pieces')} added to your stuff.`)
  })

  const choose = (key: string, place: number, id: string) => setPicks((now) => ({ ...now, [key]: [...(using[key] ?? []).slice(0, place), id] }))
  return (
    <Dialog title="I printed something" onClose={onClose}>
      <form onSubmit={onSubmit} noValidate>
        {rows.length > 0
          ? <PickList rows={rows} types={data.types} chosen={chosen} onChange={(id, value) => setChosen((now) => ({ ...now, [id]: value }))} />
          : <p className="note">There’s nothing to choose from yet.</p>}
        <p className="soft">Not on the list? {me.can('stock.manage') ? 'Add it on the Inventory page first.' : 'Ask an admin to add it.'}</p>
        {jobs.filter((j) => j.grams).map((j) => {
          const [first = '', second = ''] = using[j.key]!
          const alone = first && first !== OWN && short[j.key]! + (second ? 1 : 0) > 0
          return (
            <div key={j.key} className="stack">
              <label>
                {`Filament for ${j.color}, about ${amount(j.grams!, 'grams')}`}
                <select value={first} onChange={(e) => choose(j.key, 0, e.target.value)}>
                  <option value="" disabled>Choose…</option>
                  {spools.map((s) => <option key={s.id} value={s.id}>{`${s.name}, ${amount(s.total, 'grams')} left`}</option>)}
                  <option value={OWN}>I used my own filament</option>
                </select>
              </label>
              {alone && (
                <label>
                  {second ? 'Then this spool' : `That spool is ${amount(short[j.key]!, 'grams')} short. Which one did you use next?`}
                  <select value={second} onChange={(e) => choose(j.key, 1, e.target.value)}>
                    <option value="" disabled>Choose…</option>
                    {spools.filter((s) => s.id !== first).map((s) => <option key={s.id} value={s.id}>{`${s.name}, ${amount(s.total, 'grams')} left`}</option>)}
                  </select>
                </label>
              )}
            </div>
          )
        })}
        {jobs.some((j) => j.grams) && spools.length === 0 && <p className="soft">You don’t have any spools yet. If the team gave you one, log it with “I got something” first.</p>}
        <label>Note (optional)<input name="note" maxLength={180} autoComplete="off" /></label>
        <FormError>{error}</FormError>
        <div className="end">
          <button className="btn" disabled={busy || picked.length === 0}>{busy ? 'Saving…' : pieces > 0 ? `Add ${counted(pieces, 'pieces')}` : 'Add'}</button>
        </div>
      </form>
    </Dialog>
  )
}
