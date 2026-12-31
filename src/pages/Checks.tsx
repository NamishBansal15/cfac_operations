import { useEffect, useState } from 'react'
import { useInventory } from '../lib/inventory.ts'
import { canMake } from '../lib/make.ts'
import { supabase, type Movement, type WeighIn } from '../lib/supabase.ts'
import { amount, counted, stockError } from '../lib/text.ts'
import { useToast } from '../parts.tsx'
import { Entry } from './History.tsx'

const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })

/** What the team can make, which spools don't add up, and what went wrong. Only for people who manage stock. */
export function Checks() {
  const { data, failed, load } = useInventory()
  const [gaps, setGaps] = useState<WeighIn[]>()
  const [problems, setProblems] = useState<Movement[]>()
  const [limit, setLimit] = useState(20)
  const [broken, setBroken] = useState(false)
  const [round, setRound] = useState(0)
  const [toast, say] = useToast()

  useEffect(() => {
    let current = true
    void Promise.all([
      supabase.from('weigh_ins').select('*').gt('missing', 0).order('missing', { ascending: false }).order('id').limit(20).returns<WeighIn[]>(),
      supabase.from('history').select('*').eq('batch', 'problem').order('id', { ascending: false }).limit(limit + 1).returns<Movement[]>(),
    ]).then(([g, p]) => {
      if (!current) return
      setBroken(Boolean(g.error || p.error))
      if (g.data) setGaps(g.data as WeighIn[])
      if (p.data) setProblems(p.data as Movement[])
    })
    return () => { current = false }
  }, [round, limit])
  const undo = async (m: Movement) => {
    const { error } = await supabase.rpc('reverse_movement', { movement: m.id })
    say(error ? stockError(error) : 'Undone. Both entries stay in the history.')
    setRound((n) => n + 1)
    void load()
  }

  return (
    <>
      <a className="link" href="#/inventory">← Inventory</a>
      <h1>Checks</h1>
      {(failed || broken) && <p className="err" role="alert">Can’t load everything. <button className="link" onClick={() => { void load(); setRound(round + 1) }}>Try again</button></p>}
      <section>
        <h2>How many can we make?</h2>
        {!data && !failed && <p className="soft" role="status">Loading…</p>}
        <div className="make">
          {data && canMake(data.rows, data.recipe).map((m) => (
            <div key={m.type}>
              <b>{counted(m.count, `${data.types.find((t) => t.key === m.type)!.name.toLowerCase()}s`)}</b>
              <p>{m.parts.map((p) => counted(p.have, p.category)).join(', ')}</p>
              <p>{m.count > 0 ? `You’ll run out of ${m.shortest} first.` : `You need more ${m.shortest}.`}</p>
              {m.now < m.count && <p>{m.now} without anyone handing parts over</p>}
            </div>
          ))}
        </div>
      </section>
      <section>
        <h2>Missing filament</h2>
        <p className="soft">Weighed spools that had less than expected, biggest gap first. A small gap is normal. A big one is a reason to ask, not proof.</p>
        {gaps?.length === 0 && <p className="soft">Nothing missing.</p>}
        <div className="list">
          {gaps?.map((g) => (
            <div key={g.id} className="row">
              <span className="grow">
                <span className="name">{g.item_name}</span>
                <small>{g.holder_name} · weighed {day.format(new Date(g.logged_at))} by {g.logged_by_name}</small>
                <small>Expected {amount(g.expected, 'grams')}, found {amount(g.counted, 'grams')}</small>
              </span>
              <span className="num">−{amount(g.missing, 'grams')}</span>
            </div>
          ))}
        </div>
      </section>
      <section>
        <h2>What went wrong</h2>
        {problems?.length === 0 && <p className="soft">Nothing logged yet.</p>}
        <ul>{problems?.slice(0, limit).map((m) => <Entry key={m.id} m={m} onUndo={() => undo(m)} />)}</ul>
        {problems && problems.length > limit && <p className="foot"><button className="btn alt" onClick={() => setLimit(limit + 20)}>Show more</button></p>}
      </section>
      {toast}
    </>
  )
}
